/**
 * Business rule: AI builder edits to a pipe follow the existing collaborator
 * conflict check. A collaborator whose editor still holds the pre-edit
 * updatedAt must get the "edited by another user" error, not overwrite the
 * AI builder's change. This holds when the collaborator saves while the AI
 * builder edit is still committing.
 */
import { randomUUID } from 'crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import updateStep from '@/graphql/mutations/update-step'
import Flow from '@/models/flow'
import FlowCollaborator from '@/models/flow-collaborators'
import Step from '@/models/step'
import User from '@/models/user'
import { lockStepAndPipe } from '@/services/pipe-lock'
import type Context from '@/types/express/context'

import { createFlowWithStepsService } from '../create-flow-with-steps'
import { markPipeEdited } from '../pipe-edits'
import { updateStepParametersService } from '../update-step-parameters'

const STALE_UPDATED_AT = '2020-01-01T00:00:00.000Z'

const LOCK_WAIT_POLL_MS = 20
const LOCK_WAIT_ATTEMPTS = 250

// Resolves once a query in this test database waits on a row lock.
const waitForBlockedQuery = async (): Promise<void> => {
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    const { rows } = await Flow.knex().raw<{
      rows: { waiting: number }[]
    }>(
      "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    )

    if ((rows[0]?.waiting ?? 0) > 0) {
      return
    }

    await new Promise((resolve) => {
      setTimeout(resolve, LOCK_WAIT_POLL_MS)
    })
  }

  throw new Error('No query blocked on a lock')
}

describe('AI builder edits and collaborator conflict detection', () => {
  let owner: User
  let collaborator: User
  let flowId: string
  let actionStepId: string

  beforeEach(async () => {
    owner = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `pipe-edits-owner-${randomUUID()}@example.com`,
    })
    collaborator = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `pipe-edits-editor-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Pipe Edits Critical',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-pipe-edits',
    })

    flowId = flow.id
    actionStepId = flow.steps.find((step) => step.type === 'action')!.id

    await FlowCollaborator.query().insert({
      flowId,
      userId: collaborator.id,
      role: 'editor',
      updatedBy: owner.id,
    })

    // Raw update: the model hook would overwrite updated_at with now().
    await Flow.knex()('flows')
      .where('id', flowId)
      .update({ updated_at: STALE_UPDATED_AT, updated_by: collaborator.id })
  })

  const expectCollaboratorSaveRejected = async (): Promise<void> => {
    const flow = await Flow.query().findById(flowId).throwIfNotFound()
    expect(flow.updatedBy).toBe(owner.id)
    expect(() =>
      flow.assertNotUpdatedSince(
        String(new Date(STALE_UPDATED_AT).getTime()),
        collaborator.id,
      ),
    ).toThrow('This Pipe has been edited by another user')
  }

  it('rejects a stale collaborator save after update_step_parameters', async () => {
    await updateStepParametersService({
      user: owner,
      pipeId: flowId,
      stepId: actionStepId,
      parameters: { subject: 'Edited by AI builder' },
    })

    await expectCollaboratorSaveRejected()
  })

  it('rejects a collaborator save that overlaps an uncommitted AI builder edit', async () => {
    const aiEdit = await Step.startTransaction()
    await lockStepAndPipe({
      stepId: actionStepId,
      pipeId: flowId,
      trx: aiEdit,
    })
    await Step.query(aiEdit).patchAndFetchById(actionStepId, {
      parameters: { subject: 'Edited by AI builder' },
    })
    await markPipeEdited({ user: owner, pipeId: flowId, trx: aiEdit })

    const collaboratorSave = updateStep(
      {},
      {
        input: {
          id: actionStepId,
          flow: {
            id: flowId,
            updatedAt: String(new Date(STALE_UPDATED_AT).getTime()),
          },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { subject: 'Stale editor save' },
          connection: {},
        },
      },
      { currentUser: collaborator } as Context,
    )

    // Attached now, so the rejection is not reported as unhandled while the AI edit commits.
    const outcome = expect(collaboratorSave).rejects.toThrow(
      'This Pipe has been edited by another user',
    )

    await waitForBlockedQuery()
    await aiEdit.commit()

    await outcome
    const step = await Step.query().findById(actionStepId).throwIfNotFound()
    expect(step.parameters).toStrictEqual({ subject: 'Edited by AI builder' })
  })
})
