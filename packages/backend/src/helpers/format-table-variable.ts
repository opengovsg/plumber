import { createTableRenderer as createSharedTableRenderer } from '@plumber/shared'
import type { TableRenderer } from '@plumber/shared'

import logger from './logger'

// Logs well before the byte limit, so near-misses show up first.
const LARGE_OUTPUT_BYTES = 5 * 1024 * 1024

export const createTableRenderer = (
  options: { maxBytes?: number } = {},
): TableRenderer =>
  createSharedTableRenderer({
    ...options,
    largeOutputBytes: LARGE_OUTPUT_BYTES,
    onLargeOutput: (outputBytes) =>
      logger.warn('Table variables rendered a large output', {
        event: 'table-variable-large-output',
        outputBytes,
      }),
  })
