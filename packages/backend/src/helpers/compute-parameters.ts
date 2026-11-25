import { MAX_TABLE_VARIABLE_COLUMNS } from '@plumber/shared'
import type { TableRenderer } from '@plumber/shared'
import type { IAction } from '@plumber/types'
import get from 'lodash.get'

import type { ForEachContext } from '@/helpers/compute-for-each-parameters'
import { computeForEachParameters } from '@/helpers/compute-for-each-parameters'
import { createTableRenderer } from '@/helpers/format-table-variable'
import { hexDecode, hexEncode } from '@/helpers/hex-encoding'
import logger from '@/helpers/logger'
import type ExecutionStep from '@/models/execution-step'

import type Step from '../models/step'

/**
 * Regex to match step variables with optional hex-encoded modifier
 *
 * Format: {{step.<uuid>.<path>}} or {{step.<uuid>.<path>|<hexModifier>}}
 *
 * Examples:
 * - {{step.abc-123-def.data}}
 * - {{step.abc-123-def.data|7461626c653a636f6c31}} (with hex-encoded "table:col1")
 */
const variableRegExp =
  /({{step\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?:\.[\da-zA-Z-_ ]+)+(?:\|[a-fA-F0-9]+)?}})/g

const TABLE_MODIFIER_HEX_PREFIX = hexEncode('table:')

// M365 Excel column ids hex-encode header names of up to 255 characters, at
// most 4 UTF-8 bytes each. They are the longest column ids.
const MAX_COLUMN_ID_LENGTH = 255 * 4 * 2

// Derived from the column limit, so raising it never rejects valid modifiers.
// Each id and its comma are hex-encoded again inside the modifier.
export const MAX_MODIFIER_HEX_LENGTH =
  TABLE_MODIFIER_HEX_PREFIX.length +
  MAX_TABLE_VARIABLE_COLUMNS * 2 * (MAX_COLUMN_ID_LENGTH + 1)

// A symbol, so the flag is never saved with the step's data in or sent to the
// frontend.
const TABLE_LIMIT_EXCEEDED = Symbol('table-limit-exceeded')

/** Whether any table variable in these computed parameters hit a limit. */
export function isTableLimitExceeded(parameters: object): boolean {
  return TABLE_LIMIT_EXCEEDED in parameters
}

// A symbol, so upstream JSON data cannot pose as a marker.
export const TABLE_VARIABLE_MARKER = Symbol('table-variable-marker')

/**
 * Marker object returned when a table modifier is detected.
 * This is processed by the action's preprocessVariable function.
 */
export interface TableVariableMarker {
  [TABLE_VARIABLE_MARKER]: true
  data: unknown
  selectedColumnIds: string[]
  renderer: TableRenderer
}

export function isTableVariableMarker(
  value: unknown,
): value is TableVariableMarker {
  return (
    typeof value === 'object' &&
    value !== null &&
    TABLE_VARIABLE_MARKER in value
  )
}

// One per computeParameters call, so nested fields and arrays share the limit.
interface TableRenderContext {
  renderer: TableRenderer
  parsedSources: Map<string, unknown>
}

function findAndSubstituteVariables(
  // i.e. the `key` corresponding to this variable's form field in defineAction
  // or defineTrigger.
  parameterKey: string,
  rawValue: unknown,
  executionSteps: ExecutionStep[],
  tableRenderContext: TableRenderContext,
  preprocessVariable?: IAction['preprocessVariable'],
  forEachContext?: ForEachContext,
  preserveArrayVariables = false,
): unknown {
  if (Array.isArray(rawValue)) {
    return rawValue.map((element) =>
      findAndSubstituteVariables(
        parameterKey,
        element,
        executionSteps,
        tableRenderContext,
        preprocessVariable,
        forEachContext,
        preserveArrayVariables,
      ),
    )
  }

  // Intentionally put _after_ array check as arrays are also objects.
  if (typeof rawValue === 'object' && rawValue !== null) {
    // IMPORTANT: do not spread an accumulator here. Copying it per key is
    // quadratic in key count and blocks the event loop on large parameters.
    return Object.fromEntries(
      Object.entries(rawValue).map(([k, v]) => [
        k,
        findAndSubstituteVariables(
          k,
          v,
          executionSteps,
          tableRenderContext,
          preprocessVariable,
          forEachContext,
          preserveArrayVariables,
        ),
      ]),
    )
  }

  if (typeof rawValue !== 'string') {
    return rawValue
  }

  /**
   * TODO (kevinkim-ogp): remove this once all users have moved to the new dataOut format
   * this is for logging if users are still using the old format for for-each
   * we log this here so that it does not keep logging for each parameter that is computed
   */
  if (/items.columns.\d+.value/.test(rawValue)) {
    logger.info('Pipe using old for each dataOut format', {
      event: 'for-each-old-dataOut-format',
      executionId: executionSteps[0].executionId,
    })
  }

  const parts = rawValue.split(variableRegExp)

  const { forEachStepPosition, stepPositions, isForEachStep } =
    forEachContext || {}

  const substitutedParts = parts.map((part: string) => {
    const isVariable = part.match(variableRegExp)

    if (isVariable) {
      const stepIdAndKeyPath = part.replaceAll(/{{step.|}}/g, '') as string

      // Check for hex-encoded modifier (e.g., "|7461626c653a636f6c31")
      const modifierMatch = stepIdAndKeyPath.match(/\|([a-fA-F0-9]+)$/)

      const cleanStepIdAndKeyPath = modifierMatch
        ? stepIdAndKeyPath.replace(/\|[a-fA-F0-9]+$/, '')
        : stepIdAndKeyPath

      if (modifierMatch && modifierMatch[1].length > MAX_MODIFIER_HEX_LENGTH) {
        logger.warn('Variable modifier exceeds length limit', {
          event: 'variable-modifier-too-long',
          length: modifierMatch[1].length,
        })

        if (
          modifierMatch[1]
            .slice(0, TABLE_MODIFIER_HEX_PREFIX.length)
            .toLowerCase() === TABLE_MODIFIER_HEX_PREFIX
        ) {
          tableRenderContext.renderer.markLimitExceeded()
        }

        return part
      }

      const [stepId, ...keyPaths] = cleanStepIdAndKeyPath.split('.')

      const executionStep = executionSteps.find(
        (executionStep) => executionStep.stepId === stepId,
      )

      const data = executionStep?.dataOut

      const stepIsInForEach =
        forEachStepPosition !== undefined &&
        stepPositions?.[stepId] !== undefined &&
        stepPositions[stepId] >= forEachStepPosition

      const keyPath = keyPaths.join('.') // for lodash get to work
      let dataValue = get(data, keyPath)

      if (stepIsInForEach && executionStep && data && forEachContext) {
        dataValue = computeForEachParameters({
          data,
          keyPath,
          executionSteps,
          executionStep,
          stepId,
          forEachContext,
        })
      }

      // Handle hex-encoded modifier (e.g., table:col1,col2)
      if (modifierMatch) {
        const decodedModifier = hexDecode(modifierMatch[1])
        const [modifierType, ...modifierArgs] = decodedModifier.split(':')

        if (modifierType === 'table') {
          // Parse column IDs from modifier args (e.g., "col1,col2,col3")
          const selectedColumnIds = modifierArgs[0]
            ? [...new Set(modifierArgs[0].split(',').filter(Boolean))]
            : []

          // Handle FormSG tables where dataValue is a stringified JSON
          let tableData = dataValue
          const { renderer } = tableRenderContext

          if (typeof dataValue === 'string' && renderer.hasBudget) {
            const { parsedSources } = tableRenderContext

            if (!parsedSources.has(dataValue)) {
              try {
                parsedSources.set(dataValue, JSON.parse(dataValue))
              } catch {
                // Not valid JSON, keep as-is (will fail validation in the renderer)
                parsedSources.set(dataValue, dataValue)
              }
            }

            tableData = parsedSources.get(dataValue)
          }

          // Return marker object for preprocessVariable to handle
          const marker: TableVariableMarker = {
            [TABLE_VARIABLE_MARKER]: true,
            data: tableData,
            selectedColumnIds,
            renderer,
          }

          if (preprocessVariable) {
            return preprocessVariable(parameterKey, marker)
          }

          // If no preprocessVariable, return original variable string
          // to avoid [object Object] in string context
          return part
        }

        // Unknown modifier type - return original variable string
        logger.warn('Unsupported variable modifier type', {
          event: 'unsupported-variable-modifier-type',
          modifierType,
        })

        return part
      }

      // NOTE: dataValue could be an array if it is not processed on variables.ts
      // which is the case for formSG checkbox only, this is to deal with forEach next time
      let resolvedValue = dataValue

      if (Array.isArray(dataValue)) {
        // Default: join to a string so scalar actions stay unchanged.
        // Opt-in preserveArrayVariables keeps string[] for GatherSG Checkbox.
        if (!preserveArrayVariables && !isForEachStep) {
          resolvedValue = dataValue.join(', ')
        }
      }

      if (preprocessVariable) {
        return preprocessVariable(parameterKey, resolvedValue)
      }

      return resolvedValue
    }

    return part
  })

  /**
   * FOR-EACH STEP SPECIAL CASE:
   * for-each step only accepts 1 variable, checkbox or table
   * checkbox is an array of strings,
   * table is an object with rows and columns
   */
  if (isForEachStep) {
    // filter out empty parts as the regex matching creates an array like this:
    // ['', '{{step-variable}}', '']
    const filteredParts = substitutedParts.filter((part) => part !== '')

    return filteredParts[0]
  }

  // Only preserve a lone checkbox array when the action opted in.
  // Otherwise join so Telegram / Postman / Tiles-style string fields stay safe.
  const nonEmptyParts = substitutedParts.filter((part) => part !== '')

  if (
    preserveArrayVariables &&
    nonEmptyParts.length === 1 &&
    Array.isArray(nonEmptyParts[0])
  ) {
    return nonEmptyParts[0]
  }

  return substitutedParts
    .map((part) => (Array.isArray(part) ? part.join(', ') : part))
    .join('')
}

export default function computeParameters(
  parameters: Step['parameters'],
  executionSteps: ExecutionStep[],
  preprocessVariable?: IAction['preprocessVariable'],
  forEachContext?: ForEachContext,
  preserveArrayVariables = false,
): Step['parameters'] {
  const renderer = createTableRenderer()

  const computed = findAndSubstituteVariables(
    '', // Dummy initial value; will never be used.
    parameters,
    executionSteps,
    { renderer, parsedSources: new Map() },
    preprocessVariable,
    forEachContext,
    preserveArrayVariables,
  ) as Step['parameters']

  if (renderer.isLimitExceeded) {
    Object.defineProperty(computed, TABLE_LIMIT_EXCEEDED, { value: true })
  }

  return computed
}
