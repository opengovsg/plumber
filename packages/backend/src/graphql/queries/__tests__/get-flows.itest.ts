import { randomUUID } from 'crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import FlowCollaborator from '@/models/flow-collaborators'
import User from '@/models/user'
import { createFlowWithStepsService } from '@/services/mcp/create-flow-with-steps'

import getFlows from '../get-flows'

const createSharedPipe = async (
  owner: User,
  collaborator: User,
  name: string,
  role: 'viewer' | 'editor',
) => {
  const flow = await createFlowWithStepsService({
    user: owner,
    name,
    steps: [
      { appKey: 'formsg', key: 'newSubmission', type: 'trigger', position: 1 },
    ],
    traceId: 'trace-get-flows',
  })

  await FlowCollaborator.query().insert({
    flowId: flow.id,
    userId: collaborator.id,
    role,
    updatedBy: owner.id,
  })

  return flow
}

const listPipeNames = async (user: User, editableOnly?: boolean) => {
  // oxlint-disable-next-line typescript/no-explicit-any
  const result = await (getFlows as any)(
    null,
    { limit: 10, offset: 0, editableOnly },
    { currentUser: user },
  )

  return result.edges.map((edge: { node: { name: string } }) => edge.node.name)
}

describe('getFlows editableOnly', () => {
  let collaborator: User

  beforeEach(async () => {
    const owner = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `get-flows-owner-${randomUUID()}@example.com`,
    })

    collaborator = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `get-flows-collab-${randomUUID()}@example.com`,
    })
    await createSharedPipe(owner, collaborator, 'Viewed pipe', 'viewer')
    await createSharedPipe(owner, collaborator, 'Edited pipe', 'editor')
  })

  it('lists pipes the user can only view by default', async () => {
    expect((await listPipeNames(collaborator)).sort()).toStrictEqual([
      'Edited pipe',
      'Viewed pipe',
    ])
  })

  it('leaves out pipes the user can only view', async () => {
    expect(await listPipeNames(collaborator, true)).toStrictEqual([
      'Edited pipe',
    ])
  })
})
