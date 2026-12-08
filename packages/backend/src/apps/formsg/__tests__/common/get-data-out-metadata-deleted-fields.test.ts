import type { IExecutionStep, IJSONObject } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

vi.mock(import('@/helpers/s3'), async (importOriginal) => ({
  ...(await importOriginal()),
  parseS3Id: vi.fn<(typeof import('@/helpers/s3'))['parseS3Id']>(() => null),
}))

import getDataOutMetadata from '../../common/get-data-out-metadata'

const EXISTING_FIELD_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const DELETED_FIELD_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const LATER_FIELD_ID = 'cccccccccccccccccccccccc'
const CHILD_FIELD_KEY = `childrenbirthrecords_${EXISTING_FIELD_ID}_childname_0`
const DELETED_CHILD_FIELD_KEY = `childrenbirthrecords_${DELETED_FIELD_ID}_childname_0`

const createExecutionStep = (
  metadata: IExecutionStep['metadata'],
): IExecutionStep =>
  ({
    stepId: 'test-step-id',
    metadata,
    dataOut: {
      fields: {
        [EXISTING_FIELD_ID]: {
          question: 'Name?',
          answer: 'Alice',
          fieldType: 'textfield',
          order: 1,
        },
        [DELETED_FIELD_ID]: {
          question: 'Email?',
          answer: 'alice@example.com',
          fieldType: 'textfield',
          order: 2,
        },
        [LATER_FIELD_ID]: {
          question: 'Phone?',
          answer: '12345678',
          fieldType: 'textfield',
          order: 3,
        },
        [CHILD_FIELD_KEY]: {
          question: 'Child name',
          answer: 'Bob',
          fieldType: 'children',
          order: 4,
        },
        [DELETED_CHILD_FIELD_KEY]: {
          question: 'Child name',
          answer: 'Carol',
          fieldType: 'children',
          order: 5,
        },
      },
      submissionId: 'sub-123',
      formId: 'form-123',
    },
  }) as unknown as IExecutionStep

describe('getDataOutMetadata - deleted questions', () => {
  // The stored parameters of the trigger step that produced the execution step.
  let stepParameters: IJSONObject
  let stepQueries: QueryRecording

  beforeEach(() => {
    stepParameters = {}
    stepQueries = recordModelQueries(({ statement, bindings }) =>
      statement.startsWith('select steps.* from steps') &&
      bindings.includes('test-step-id')
        ? { rows: [{ id: 'test-step-id', parameters: stepParameters }] }
        : undefined,
    )
  })

  afterEach(() => {
    stepQueries.restore()
  })

  it('hides answers to questions absent from formFieldIds', async () => {
    const result = await getDataOutMetadata(
      createExecutionStep({
        formFieldIds: [EXISTING_FIELD_ID, LATER_FIELD_ID],
      }),
    )

    expect(result!.fields[DELETED_FIELD_ID]).toStrictEqual({ isHidden: true })
    expect(result!.fields[DELETED_CHILD_FIELD_KEY]).toStrictEqual({
      isHidden: true,
    })
    expect(result!.fields[CHILD_FIELD_KEY].isHidden).toBeUndefined()
  })

  it('numbers questions as if the deleted question never existed', async () => {
    const result = await getDataOutMetadata(
      createExecutionStep({
        formFieldIds: [EXISTING_FIELD_ID, LATER_FIELD_ID],
      }),
    )

    expect(result!.fields[LATER_FIELD_ID].question.label).toStrictEqual(
      'Question 2',
    )
  })

  it('hides a deleted children parent that an MRF step still lists', async () => {
    stepParameters = {
      mrf: {
        defaultStepName: 'Step 2',
        formWorkflowStepId: 'wf-step-002',
        type: 'static',
        fields: [EXISTING_FIELD_ID, DELETED_FIELD_ID],
      },
    }

    const result = await getDataOutMetadata(
      createExecutionStep({
        formFieldIds: [EXISTING_FIELD_ID],
      }),
    )

    expect(result!.fields[DELETED_CHILD_FIELD_KEY]).toStrictEqual({
      isHidden: true,
    })
    expect(result!.fields[CHILD_FIELD_KEY].isHidden).toBeUndefined()
  })

  it('shows every answer when the trigger recorded no field IDs', async () => {
    const result = await getDataOutMetadata(createExecutionStep({}))

    expect(result!.fields[DELETED_FIELD_ID].isHidden).toBeUndefined()
  })
})
