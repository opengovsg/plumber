/**
 * Reports AI Builder tool output sizes and per-call model input tokens from Langfuse.
 *
 * Sizes the shape-preserving tool output caps and the compaction token threshold.
 * Reads observations, because each trace's observations cover only its own turn.
 *
 * Credentials come from the dev 1Password environment, so run it through pnpm:
 *   pnpm run tool-output-sizes [--environment=prod] [--days=30] [--token-days=1]
 */
import { z } from 'zod'

import { buildLangfuseClient } from './lib/client.mjs'
import {
  CLIENT_TIMEOUT_MS,
  MIN_PAGE_SIZE,
  PAGE_SIZE,
  REQUEST_OPTIONS,
} from './lib/constants.mjs'
import { describeError, fail, isQueryTimeout } from './lib/utils/errors.mjs'
import { createProgress } from './lib/utils/terminal.mjs'

const DAY_MS = 24 * 3_600_000
const WINDOW_MS = 6 * 3_600_000
const TOP_N = 10

// Offset pages can skip a row when timestamps tie, and a refetch can return it.
const WINDOW_ATTEMPTS = 3

// Each model call observation carries the whole prompt, so pages stay small.
const MODEL_CALL_PAGE_SIZE = 20
const FLAGS = { environment: 'prod', days: '30', 'token-days': '1' }

// Langfuse names each AI SDK tool span after its tool. The per-turn "ai-chat-stream" generation is excluded.
const TOOL_CALL_QUERY = { type: 'TOOL' }

const MODEL_CALL_QUERY = {
  type: 'GENERATION',
  name: 'ai-chat-stream:ai.streamText.doStream',
}

const NORMALIZED_INPUT_KEYS = [
  'input',
  'input_cached_tokens',
  'input_cache_creation',
  'input_cache_creation_5m',
  'input_cache_creation_1h',
]

const parseFlags = (argv) => {
  const values = { ...FLAGS }

  for (const arg of argv) {
    const match = /^--([a-z-]+)=(.+)$/.exec(arg)

    if (!match || !Object.hasOwn(FLAGS, match[1])) {
      fail(
        `Unknown argument "${arg}". Flags: ${Object.keys(FLAGS).join(', ')}.`,
      )
    }

    values[match[1]] = match[2]
  }

  const days = Number(values.days)
  const tokenDays = Number(values['token-days'])

  if (
    !(Number.isFinite(days) && days > 0) ||
    !(Number.isFinite(tokenDays) && tokenDays > 0)
  ) {
    fail('--days and --token-days must be positive numbers.')
  }

  return { environment: values.environment, days, tokenDays }
}

const parseJson = (value) => {
  if (typeof value !== 'string') {
    return value
  }

  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

// Langfuse stores attribute values as strings or numbers, and a bad value must not drop a whole row.
const tokenCount = z.coerce
  .number()
  .pipe(z.number().finite())
  .optional()
  .catch(undefined)

const toolAttributesSchema = z
  .object({ 'ai.operationId': z.string().optional() })
  .catch({})

const executeStepOutputSchema = z.preprocess(
  parseJson,
  z.object({
    success: z.literal(true),
    dataOut: z.unknown().refine((value) => value != null),
  }),
)

const anthropicMetadataSchema = z.object({
  cacheCreationInputTokens: tokenCount,
  usage: z
    .object({
      input_tokens: tokenCount,
      cache_read_input_tokens: tokenCount,
      cache_creation_input_tokens: tokenCount,
    })
    .optional()
    .catch(undefined),
})

const modelCallAttributesSchema = z
  .object({
    'ai.usage.inputTokens': tokenCount,
    'ai.usage.cachedInputTokens': tokenCount,
    'ai.response.providerMetadata': z
      .preprocess(
        parseJson,
        z.object({ anthropic: anthropicMetadataSchema.optional() }),
      )
      .optional()
      .catch(undefined),
  })
  .catch({})

const usageDetailsSchema = z
  .object(
    Object.fromEntries(NORMALIZED_INPUT_KEYS.map((key) => [key, tokenCount])),
  )
  .catch({})

const attributesOf = (observation) => {
  return observation.metadata?.attributes ?? observation.metadata ?? {}
}

const byteSize = (value) => {
  if (value === null || value === undefined) {
    return 0
  }

  return Buffer.byteLength(
    typeof value === 'string' ? value : JSON.stringify(value),
  )
}

const toToolCall = (observation) => {
  const { 'ai.operationId': operationId } = toolAttributesSchema.parse(
    attributesOf(observation),
  )

  if (operationId !== undefined && operationId !== 'ai.toolCall') {
    return { id: observation.id, unclassified: true }
  }

  const executeStep =
    observation.name === 'execute_step'
      ? executeStepOutputSchema.safeParse(observation.output)
      : null

  return {
    id: observation.id,
    tool: observation.name,
    traceId: observation.traceId,
    bytes: observation.output == null ? null : byteSize(observation.output),
    // The planned cap applies to dataOut, not the whole result.
    dataOutBytes:
      executeStep?.success === true ? byteSize(executeStep.data.dataOut) : null,
  }
}

/**
 * IMPORTANT: Langfuse subtracts cache tokens from the AI SDK's already-uncached input and clamps at 0, so usageDetails
 * undercounts. The provider's own counts are exact. Without them, the normalized buckets give a lower bound.
 */
const toModelCall = (observation) => {
  const attributes = attributesOf(observation)
  const parsed = modelCallAttributesSchema.parse(attributes)
  const anthropic = parsed['ai.response.providerMetadata']?.anthropic

  const uncached =
    parsed['ai.usage.inputTokens'] ?? anthropic?.usage?.input_tokens

  const reads =
    parsed['ai.usage.cachedInputTokens'] ??
    anthropic?.usage?.cache_read_input_tokens

  const writes =
    anthropic?.cacheCreationInputTokens ??
    anthropic?.usage?.cache_creation_input_tokens

  if ([uncached, reads, writes].every(Number.isFinite)) {
    return { id: observation.id, exact: uncached + reads + writes }
  }

  const usage = usageDetailsSchema.parse(observation.usageDetails ?? {})

  const lowerBound = NORMALIZED_INPUT_KEYS.reduce(
    (sum, key) => sum + (usage[key] ?? 0),
    0,
  )

  // Aborted or failed calls carry no response attributes and zero usage.
  if (lowerBound === 0) {
    return { id: observation.id, missing: true }
  }

  return {
    id: observation.id,
    lowerBound,
    attributeKeys: Object.keys(attributes),
  }
}

/** Fetches one window in full, so a retry after a query timeout cannot double count. */
const fetchWindow = async (client, query, start, end, pageSize, toRow) => {
  let limit = pageSize

  for (;;) {
    try {
      const rows = []

      for (let page = 1; ; page++) {
        const response = await client.api.observations.getMany(
          {
            ...query,
            page,
            limit,
            fromStartTime: new Date(start).toISOString(),
            toStartTime: new Date(end).toISOString(),
          },
          REQUEST_OPTIONS,
        )

        rows.push(...response.data.map(toRow))

        if (page >= response.meta.totalPages) {
          return { rows, totalItems: response.meta.totalItems }
        }
      }
    } catch (error) {
      if (!isQueryTimeout(error) || limit <= MIN_PAGE_SIZE) {
        fail(
          `${describeError(error)} (window ${new Date(start).toISOString()}, page size ${limit})`,
        )
      }

      limit = Math.max(MIN_PAGE_SIZE, Math.floor(limit / 2))
    }
  }
}

const collectRows = async (client, query, from, to, pageSize, toRow, label) => {
  const windows = Math.ceil((to.getTime() - from.getTime()) / WINDOW_MS)
  const progress = createProgress(label)
  const seen = new Set()
  const rows = []
  let missing = 0
  progress.update(0, windows)

  // IMPORTANT: Rome times out on large queries, so walk the range in small windows.
  for (let i = 0; i < windows; i++) {
    const start = from.getTime() + i * WINDOW_MS
    const end = Math.min(start + WINDOW_MS, to.getTime())
    const windowRows = new Map()
    let expected = 0

    for (let attempt = 0; attempt < WINDOW_ATTEMPTS; attempt++) {
      const result = await fetchWindow(
        client,
        query,
        start,
        end,
        pageSize,
        toRow,
      )

      expected = result.totalItems

      for (const row of result.rows) {
        windowRows.set(row.id, row)
      }

      if (windowRows.size >= expected) {
        break
      }
    }

    missing += Math.max(0, expected - windowRows.size)

    for (const row of windowRows.values()) {
      if (!seen.has(row.id)) {
        seen.add(row.id)
        rows.push(row)
      }
    }

    progress.update(i + 1, windows)
  }

  progress.finish()

  return { rows, missing }
}

const percentile = (sorted, p) => {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? null
}

const summarize = (values) => {
  const sorted = [...values].sort((a, b) => a - b)

  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p99: percentile(sorted, 99),
    max: sorted.at(-1) ?? null,
  }
}

const sizeRow = (sizes) => {
  return {
    ...summarize(sizes),
    over20KB: sizes.filter((b) => b > 20_000).length,
    over100KB: sizes.filter((b) => b > 100_000).length,
  }
}

const warnIfIncomplete = (missing) => {
  if (missing > 0) {
    console.warn(
      `INCOMPLETE: Langfuse counted ${missing} observation(s) that paging never returned. The figures above omit them.`,
    )
  }
}

const reportToolCalls = ({ rows, missing }) => {
  const sizesByTool = new Map()
  const dataOutSizes = []
  let unclassified = 0
  let missingOutput = 0

  for (const row of rows) {
    if (row.unclassified) {
      unclassified++
      continue
    }

    if (row.bytes === null) {
      missingOutput++
      continue
    }

    if (!sizesByTool.has(row.tool)) {
      sizesByTool.set(row.tool, [])
    }

    sizesByTool.get(row.tool).push(row.bytes)

    if (row.dataOutBytes !== null) {
      dataOutSizes.push(row.dataOutBytes)
    }
  }

  console.log('Tool output bytes')
  console.table({
    ...Object.fromEntries(
      [...sizesByTool.entries()].map(([tool, sizes]) => [tool, sizeRow(sizes)]),
    ),
    'execute_step dataOut (successful)': sizeRow(dataOutSizes),
  })
  console.log(
    `Skipped: ${unclassified} non-tool TOOL observations, ${missingOutput} with no output.`,
  )
  warnIfIncomplete(missing)

  const largest = rows
    .filter((row) => !row.unclassified && row.bytes !== null)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, TOP_N)
    .map(({ tool, bytes, traceId }) => ({ tool, bytes, traceId }))

  console.log(`\nLargest ${TOP_N} tool outputs`)
  console.table(largest)
}

const reportModelCalls = ({ rows, missing }) => {
  const exact = rows.filter((row) => row.exact !== undefined)
  const lowerBound = rows.filter((row) => row.lowerBound !== undefined)
  const noUsage = rows.filter((row) => row.missing).length

  console.log(
    '\nInput tokens per model call (uncached + cache read + cache write)',
  )
  console.table({
    exact: summarize(exact.map((row) => row.exact)),
    'lower bound (no provider counts)': summarize(
      lowerBound.map((row) => row.lowerBound),
    ),
  })
  console.log(
    `Skipped: ${noUsage} model calls with no usage (aborted or failed).`,
  )
  warnIfIncomplete(missing)

  if (lowerBound.length > 0) {
    console.log(
      'Metadata attribute keys on a lower-bound row:',
      lowerBound[0].attributeKeys,
    )
  }
}

const main = async () => {
  const { environment, days, tokenDays } = parseFlags(process.argv.slice(2))
  const to = new Date()
  const toolFrom = new Date(to.getTime() - days * DAY_MS)
  const modelFrom = new Date(to.getTime() - tokenDays * DAY_MS)

  if (![toolFrom, modelFrom].every((date) => Number.isFinite(date.getTime()))) {
    fail('--days and --token-days reach past the earliest valid date.')
  }

  const client = buildLangfuseClient('aiBuilder', process.env, {
    timeout: CLIENT_TIMEOUT_MS,
  })

  console.log(
    `AI Builder ${environment}: tool outputs over ${days} day(s), model calls over ${tokenDays} day(s), up to ${to.toISOString()}\n`,
  )
  reportToolCalls(
    await collectRows(
      client,
      { ...TOOL_CALL_QUERY, environment },
      toolFrom,
      to,
      PAGE_SIZE,
      toToolCall,
      'Tool calls',
    ),
  )
  reportModelCalls(
    await collectRows(
      client,
      { ...MODEL_CALL_QUERY, environment },
      modelFrom,
      to,
      MODEL_CALL_PAGE_SIZE,
      toModelCall,
      'Model calls',
    ),
  )
}

main().catch((error) => {
  console.error(describeError(error))
  process.exitCode = 1
})
