import type { S3Client } from '@aws-sdk/client-s3'

import { s3CompletionStore } from './completion-stores'
import {
  COMPLETION_PREFIX,
  type CompletionStore,
  type JobState,
  latestFullCopy,
  loadJobState,
} from './day-completion'
import {
  EXECUTION_HISTORY_START,
  executionDailyTable,
  executionStepDailyTable,
} from './execution-tables'
import {
  EXPORT_APP_ENVS,
  s3Sink,
  type SilverSink,
} from './export-silver-tables'
import logger from './logger'
import { MUTATION_LOG_TABLE } from './mutation-log/export-mutation-log'
import { FLOW_EDIT_DAILY_TABLE } from './mutation-log/flow-edit-daily'
import { addSgtDays, previousSgtDay } from './sgt-day'
import {
  buildSilverKey,
  encodeSilverTable,
  type ParquetColumns,
} from './silver-table'

export const PIPELINE_STATUS_TABLE = 'pipeline_status'

// Job names are table names. Anything else in the completion folder, such as a local export's source.json, is not a job.
const JOB_NAME = /^[a-z0-9_]+$/

/**
 * Silver tables that a job writes beside its own output, and the first job version that wrote each.
 *
 * Dashboards look a table up by its own name, so each gets its own row.
 */
const DERIVED_TABLES: Record<string, { table: string; fromVersion: number }[]> =
  {
    [MUTATION_LOG_TABLE]: [{ table: FLOW_EDIT_DAILY_TABLE, fromVersion: 2 }],
  }

/**
 * The first day a day table can hold, for tables that never write a full copy.
 *
 * Without it, an unbroken run back to that day still reads as partial history.
 */
const HISTORY_STARTS: Record<string, string> = {
  [executionDailyTable.name]: EXECUTION_HISTORY_START,
  [executionStepDailyTable.name]: EXECUTION_HISTORY_START,
}

// A type, not an interface, so it satisfies SilverRow's index signature.
export type PipelineStatusRow = {
  table_name: string
  data_through: string | null
  history_from: string | null
  has_all_history: boolean
  checked_at: Date
}

const PIPELINE_STATUS_COLUMNS: ParquetColumns<PipelineStatusRow> = {
  table_name: 'STRING',
  data_through: 'STRING',
  history_from: 'STRING',
  has_all_history: 'BOOLEAN',
  checked_at: 'TIMESTAMP',
}

/**
 * Finds the unbroken run of finished days that ends at the latest one.
 *
 * A full copy holds every earlier day, so a run that reaches one covers all history.
 */
export const toPipelineStatusRow = (
  tableName: string,
  state: JobState,
  checkedAt: Date,
): PipelineStatusRow => {
  const days = new Set(state.completions.map((completion) => completion.day))
  const through = [...days].sort().at(-1) ?? null
  const lastFull = latestFullCopy(state.completions)
  const historyStart = HISTORY_STARTS[tableName]

  const row = {
    table_name: tableName,
    data_through: through,
    checked_at: checkedAt,
  }

  if (!through) {
    return { ...row, history_from: null, has_all_history: false }
  }

  let from = through

  for (;;) {
    if (
      (lastFull && from <= lastFull.day) ||
      (historyStart && from === historyStart)
    ) {
      return { ...row, history_from: null, has_all_history: true }
    }

    const previous = addSgtDays(from, -1)

    if (!days.has(previous)) {
      return { ...row, history_from: from, has_all_history: false }
    }

    from = previous
  }
}

// Jobs are found from the completion files, so a new day table needs no change here.
// IMPORTANT: S3 lists every nested key but the local store lists only job folders, so jobs come from the first segment.
export const readPipelineStatus = async (
  store: CompletionStore,
  checkedAt: Date,
): Promise<PipelineStatusRow[]> => {
  const jobs = new Set<string>()

  for (const { key } of await store.list(COMPLETION_PREFIX)) {
    const job = key.slice(COMPLETION_PREFIX.length).split('/')[0]

    if (JOB_NAME.test(job)) {
      jobs.add(job)
    }
  }

  const rows: PipelineStatusRow[] = []

  for (const job of [...jobs].sort()) {
    // IMPORTANT: check every completion file. A backfill can overwrite a day older than the coverage window and stop before its new completion file.
    const state = await loadJobState(store, job, previousSgtDay(checkedAt), {
      checkAll: true,
    })

    // A job whose every completion file is outdated still gets a row, so it shows as having no data.
    if (state.newestVersion.size === 0 && !state.startDay) {
      continue
    }

    rows.push(toPipelineStatusRow(job, state, checkedAt))

    for (const { table, fromVersion } of DERIVED_TABLES[job] ?? []) {
      const completions = state.completions.filter(
        ({ version }) => version >= fromVersion,
      )

      rows.push(
        toPipelineStatusRow(table, { ...state, completions }, checkedAt),
      )
    }
  }

  return rows.sort((a, b) => a.table_name.localeCompare(b.table_name))
}

interface WritePipelineStatusParams {
  sink: SilverSink
  store: CompletionStore
  now?: Date
  signal?: AbortSignal
}

export const writePipelineStatus = async ({
  sink,
  store,
  now = new Date(),
  signal,
}: WritePipelineStatusParams): Promise<void> => {
  const rows = await readPipelineStatus(store, now)
  const key = buildSilverKey(PIPELINE_STATUS_TABLE)
  // Archival stops waiting at the deadline, so a late read must not then replace the snapshot.
  signal?.throwIfAborted()
  await sink(key, encodeSilverTable({ columns: PIPELINE_STATUS_COLUMNS }, rows))
  logger.info({
    event: 'analytics.pipeline_status.written',
    key,
    tables: rows.map(({ table_name, data_through, history_from }) => ({
      table: table_name,
      dataThrough: data_through,
      historyFrom: history_from,
    })),
  })
}

interface ExportPipelineStatusParams {
  s3Client: S3Client
  appEnv: string
  bucket: string | undefined
  now?: Date
  signal?: AbortSignal
}

/**
 * Writes how far each day table reaches, so a dashboard can mark history that is still filling in.
 *
 * IMPORTANT: run it after every other export, so it sees that night's completion files.
 */
export const exportPipelineStatus = async ({
  s3Client,
  appEnv,
  bucket,
  now,
  signal,
}: ExportPipelineStatusParams): Promise<void> => {
  if (!EXPORT_APP_ENVS.has(appEnv)) {
    logger.info({ event: 'analytics.pipeline_status.skipped', appEnv })

    return
  }

  if (!bucket) {
    throw new Error(`ANALYTICS_BUCKET must be set in ${appEnv}`)
  }

  await writePipelineStatus({
    sink: s3Sink(s3Client, bucket, signal),
    store: s3CompletionStore(s3Client, bucket, signal),
    now,
    signal,
  })
}
