import { describe, expect, it } from 'vitest'

import {
  createColumnAiBuilderConfig,
  createTileAiBuilderConfig,
} from '../tile-ai-builder-config'

describe('tile AI builder config', () => {
  it('stamps create_tile origin', () => {
    expect(createTileAiBuilderConfig('trace-1')).toStrictEqual({
      aiBuilderConfig: {
        traceId: 'trace-1',
      },
    })
  })

  it('stamps column origin', () => {
    expect(
      createColumnAiBuilderConfig('trace-2', 'add_tile_columns'),
    ).toStrictEqual({
      aiBuilderConfig: {
        traceId: 'trace-2',
        tool: 'add_tile_columns',
      },
    })
  })
})
