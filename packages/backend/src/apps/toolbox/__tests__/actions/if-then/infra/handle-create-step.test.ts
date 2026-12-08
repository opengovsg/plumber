// Avoid cyclic imports when importing the toolbox helpers
import '@/apps'
import type { IStepConfig } from '@plumber/types'
import { afterEach, describe, expect, it } from 'vitest'

import { fixupEndStepOnCreateStep } from '@/apps/toolbox/actions/if-then/infra/handle-create-step'
import { BLOCK_END_STEP_ID } from '@/apps/toolbox/common/constants'
import Flow from '@/models/flow'
import Step from '@/models/step'
import { buildStep } from '@/test/build-step'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

interface Fixture {
  id: string
  appKey?: string
  key?: string
  position: number
  config: IStepConfig
}

const trigger = (position: number): Fixture => ({
  id: `trigger${position}`,
  appKey: 'formsg',
  key: 'newSubmission',
  position,
  config: {},
})

const plain = (
  id: string,
  position: number,
  config: IStepConfig = {},
): Fixture => ({
  id,
  appKey: 'postman',
  key: 'sendTransactionalEmail',
  position,
  config,
})

const ifThen = (
  id: string,
  position: number,
  config: IStepConfig = {},
): Fixture => ({
  id,
  appKey: 'toolbox',
  key: 'ifThen',
  position,
  config,
})

const FLOW_ID = 'flow1'

const PIN_END_STEP = `config = jsonb_set(config, '{${BLOCK_END_STEP_ID}}', `
const SHIFT_POSITIONS = 'position = position - 1'
const SOFT_DELETE = 'update steps set deleted_at = '

// The writes fixupEndStepOnCreateStep makes, as compiled statements.
const writesOf = (recording: QueryRecording) =>
  recording.queries
    .filter(
      ({ statement }) =>
        statement.startsWith('update steps') ||
        statement.startsWith('delete from steps'),
    )
    .map(({ statement, bindings }) => ({ statement, bindings }))

describe(fixupEndStepOnCreateStep, () => {
  let recording: QueryRecording | undefined

  afterEach(() => {
    recording?.restore()
    recording = undefined
  })

  // `stepsAfterBlankRemoval` stands in for what a real DB re-fetch would
  // return after the blank-cleanup deletes and compacts positions.
  // The first steps read returns `initialSteps`, every later read this.
  const runFixup = async ({
    initialSteps,
    stepsAfterBlankRemoval = initialSteps,
    previousStepId,
  }: {
    initialSteps: Fixture[]
    stepsAfterBlankRemoval?: Fixture[]
    previousStepId: string
  }): Promise<QueryRecording> => {
    let stepReads = 0

    recording = recordModelQueries(({ statement }) => {
      if (statement.startsWith('select steps.* from steps')) {
        stepReads += 1

        return { rows: stepReads === 1 ? initialSteps : stepsAfterBlankRemoval }
      }

      // Step's update hook checks that the pipe is not published.
      if (
        statement.startsWith('select count(*) as count from (select steps.*')
      ) {
        return { rows: [{ count: 0 }] }
      }

      const isWrite =
        statement.startsWith('update steps') ||
        statement.startsWith('delete from steps')

      return isWrite || ['BEGIN;', 'COMMIT;', 'ROLLBACK'].includes(statement)
        ? {}
        : undefined
    })

    const flow = Flow.fromJson({ id: FLOW_ID }, { skipValidation: true })

    await Step.knex().transaction((trx) =>
      fixupEndStepOnCreateStep({
        trx,
        flow,
        previousBlockId: 'block',
        previousStep: buildStep({ id: previousStepId }),
        newStep: buildStep({ id: 'newStep' }),
        wantsSelfEndStep: false,
      }),
    )

    return recording
  }

  // A leftover blank child from the V1 branch initializer.
  const blank = (id: string, position: number): Fixture => ({
    id,
    position,
    config: {},
  })

  it('deletes a leftover V1 blank placeholder before pinning a block reached via add-after-block', async () => {
    const block = ifThen('block', 2)
    const blankChild = blank('blankChild', 3)
    const newStep = plain('newStep', 4)

    const queries = await runFixup({
      initialSteps: [trigger(1), block, blankChild, newStep],
      stepsAfterBlankRemoval: [trigger(1), block, { ...newStep, position: 3 }],
      previousStepId: 'blankChild',
    })

    // The placeholder is deleted, so the block (with no other member left)
    // self-references instead of adopting the deleted placeholder as its
    // endStep.
    expect(writesOf(queries)).toStrictEqual([
      {
        statement: expect.stringContaining(SOFT_DELETE),
        bindings: [expect.any(String), expect.any(String), 'blankChild'],
      },
      {
        statement: expect.stringContaining(SHIFT_POSITIONS),
        bindings: [expect.any(String), 3, FLOW_ID],
      },
      {
        statement: expect.stringContaining(PIN_END_STEP),
        bindings: [expect.any(String), JSON.stringify('block'), 'block'],
      },
    ])
  })

  it('pins directly to a real last member, with no cleanup, when there is no blank placeholder', async () => {
    const block = ifThen('block', 2)
    const real = plain('real', 3)
    const newStep = plain('newStep', 4)

    const queries = await runFixup({
      initialSteps: [trigger(1), block, real, newStep],
      previousStepId: 'real',
    })

    expect(writesOf(queries)).toStrictEqual([
      {
        statement: expect.stringContaining(PIN_END_STEP),
        bindings: [expect.any(String), JSON.stringify('real'), 'block'],
      },
    ])
  })
})
