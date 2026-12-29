import { fromPartial } from '@total-typescript/shoehorn'
import { asSchema } from 'ai'
import { describe, expect, it } from 'vitest'

import type User from '@/models/user'

import { createMcpBridgeTools } from '../mcp-bridge-tools'

const tools = createMcpBridgeTools(fromPartial<User>({}), 'trace-1')

// IMPORTANT: @ai-sdk/provider-utils 3.0.28 told the model these fields accept no keys. 3.0.34 fixed it.
describe('tool schemas sent to the model', () => {
  it('lets create_pipe fill in the parameters of steps and inner steps', () => {
    const { jsonSchema } = asSchema(tools.create_pipe.inputSchema)

    expect(jsonSchema).toHaveProperty(
      'properties.steps.items.properties.parameters.additionalProperties',
      {},
    )
    expect(jsonSchema).toHaveProperty(
      'properties.steps.items.properties.steps.items.properties.parameters.additionalProperties',
      {},
    )
  })

  it('lets update_step_parameters fill in parameters and their labels', () => {
    const { jsonSchema } = asSchema(tools.update_step_parameters.inputSchema)

    expect(jsonSchema).toHaveProperty(
      'properties.parameters.additionalProperties',
      {},
    )
    expect(jsonSchema).toHaveProperty(
      'properties.parameter_labels.additionalProperties',
      { type: 'string' },
    )
  })
})
