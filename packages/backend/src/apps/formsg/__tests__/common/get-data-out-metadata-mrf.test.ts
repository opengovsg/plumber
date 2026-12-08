import type { IExecutionStep, IJSONObject } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  },
}))

vi.mock(import('@/helpers/s3'), async (importOriginal) => ({
  ...(await importOriginal()),
  parseS3Id: vi.fn<(typeof import('@/helpers/s3'))['parseS3Id']>(() => null),
}))

import getDataOutMetadata from '../../common/get-data-out-metadata'

const createExecutionStep = (
  fields: Record<
    string,
    {
      question: string
      answer?: string
      fieldType: string
      order: number
      myInfo?: { attr: string }
    }
  >,
): IExecutionStep =>
  ({
    stepId: 'test-step-id',
    dataOut: {
      fields,
      submissionId: 'sub-123',
      formId: 'form-123',
    },
  }) as unknown as IExecutionStep

// The stored parameters of the trigger step that produced the execution step.
let stepParameters: IJSONObject
let stepQueries: QueryRecording

const answerStepQueries = () => {
  stepParameters = {}
  stepQueries = recordModelQueries(({ statement, bindings }) =>
    statement.startsWith('select steps.* from steps') &&
    bindings.includes('test-step-id')
      ? { rows: [{ id: 'test-step-id', parameters: stepParameters }] }
      : undefined,
  )
}

describe('getDataOutMetadata - MRF field filtering', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    answerStepQueries()
  })

  afterEach(() => {
    stepQueries.restore()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('when parameters.mrf is set', () => {
    beforeEach(() => {
      stepParameters = {
        mrf: {
          defaultStepName: 'Step 2',
          formWorkflowStepId: 'wf-step-002',
          type: 'static',
          fields: ['field1', 'field3'],
          approvalField: undefined,
        },
      }
    })

    it('should hide fields not in mrf.fields', async () => {
      const executionStep = createExecutionStep({
        field1: {
          question: 'Name?',
          answer: 'Alice',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Email?',
          answer: 'alice@example.com',
          fieldType: 'textfield',
          order: 2,
        },
        field3: {
          question: 'Phone?',
          answer: '12345678',
          fieldType: 'textfield',
          order: 3,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      // field2 is not in mrf.fields, so all its properties should be hidden
      expect(result.fields.field2).toStrictEqual({
        isHidden: true,
      })
    })

    it('should show fields that are in mrf.fields with normal metadata', async () => {
      const executionStep = createExecutionStep({
        field1: {
          question: 'Name?',
          answer: 'Alice',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Email?',
          answer: 'alice@example.com',
          fieldType: 'textfield',
          order: 2,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      // field1 is in mrf.fields, should have normal question/answer metadata
      expect(result.fields.field1.question).toStrictEqual(
        expect.objectContaining({
          type: 'text',
          label: expect.stringContaining('Question'),
        }),
      )
      expect(result.fields.field1.answer).toStrictEqual(
        expect.objectContaining({
          type: 'text',
        }),
      )
    })

    it('should mark approval field answer type as approval', async () => {
      stepParameters = {
        mrf: {
          defaultStepName: 'Step 2',
          formWorkflowStepId: 'wf-step-002',
          type: 'static',
          fields: ['field1', 'field2'],
          approvalField: 'field2',
        },
      }

      const executionStep = createExecutionStep({
        field1: {
          question: 'Name?',
          answer: 'Alice',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Do you approve?',
          answer: 'Yes',
          fieldType: 'textfield',
          order: 2,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      expect(result.fields.field2.answer.type).toBe('approval')
    })

    it('should not mark non-approval fields as approval', async () => {
      stepParameters = {
        mrf: {
          defaultStepName: 'Step 2',
          formWorkflowStepId: 'wf-step-002',
          type: 'static',
          fields: ['field1', 'field2'],
          approvalField: 'field2',
        },
      }

      const executionStep = createExecutionStep({
        field1: {
          question: 'Name?',
          answer: 'Alice',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Do you approve?',
          answer: 'Yes',
          fieldType: 'textfield',
          order: 2,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      expect(result.fields.field1.answer.type).toBe('text')
    })

    it('should increment question order for all fields including hidden MRF fields', async () => {
      // field1 (order 1), field2 (hidden, order 2), field3 (order 3)
      // Hidden fields still consume order numbers
      const executionStep = createExecutionStep({
        field1: {
          question: 'Q1',
          answer: 'A1',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Q2',
          answer: 'A2',
          fieldType: 'textfield',
          order: 2,
        },
        field3: {
          question: 'Q3',
          answer: 'A3',
          fieldType: 'textfield',
          order: 3,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      // field1 is visible, gets question order 1
      expect(result.fields.field1.question.label).toBe('Question 1')
      // field3 is visible, gets question order 3 (field2 consumed order 2 even though hidden)
      expect(result.fields.field3.question.label).toBe('Question 3')
    })

    it('should handle mrf.approvalField being undefined', async () => {
      // approvalField is already undefined in the default beforeEach setup
      const executionStep = createExecutionStep({
        field1: {
          question: 'Q1',
          answer: 'A1',
          fieldType: 'textfield',
          order: 1,
        },
        field3: {
          question: 'Q3',
          answer: 'A3',
          fieldType: 'textfield',
          order: 2,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      // No field should have type 'approval'
      expect(result.fields.field1.answer.type).toBe('text')
      expect(result.fields.field3.answer.type).toBe('text')
    })

    it('should hide all fields when mrf.fields is empty', async () => {
      stepParameters = {
        mrf: {
          defaultStepName: 'Step 2',
          formWorkflowStepId: 'wf-step-002',
          type: 'static',
          fields: [],
          approvalField: undefined,
        },
      }

      const executionStep = createExecutionStep({
        field1: {
          question: 'Q1',
          answer: 'A1',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Q2',
          answer: 'A2',
          fieldType: 'textfield',
          order: 2,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      // All fields should have the hidden structure
      expect(result.fields.field1).toStrictEqual({
        isHidden: true,
      })
      expect(result.fields.field2).toStrictEqual({
        isHidden: true,
      })
    })

    it('should show children subfields when their children field is in mrf.fields', async () => {
      const executionStep = createExecutionStep({
        childrenbirthrecords_field1_childname_0: {
          question: '[MyInfo] Child 1 Name',
          answer: 'Jackson Kuan',
          fieldType: 'children',
          order: 1,
        },
        childrenbirthrecords_field1_childrace_0: {
          question: '[MyInfo] Child 1 Race',
          answer: 'CHINESE',
          fieldType: 'children',
          order: 2,
        },
      })

      const result = await getDataOutMetadata(executionStep)

      expect(
        result!.fields.childrenbirthrecords_field1_childname_0.question.label,
      ).toBe('Question 1.1')
      expect(
        result!.fields.childrenbirthrecords_field1_childrace_0.answer.label,
      ).toBe('1.2. [MyInfo] Child 1 Race')
    })

    it('should hide children subfields when their children field is not in mrf.fields', async () => {
      const executionStep = createExecutionStep({
        childrenbirthrecords_field2_childname_0: {
          question: '[MyInfo] Child 1 Name',
          answer: 'Jackson Kuan',
          fieldType: 'children',
          order: 1,
        },
      })

      const result = await getDataOutMetadata(executionStep)

      expect(
        result!.fields.childrenbirthrecords_field2_childname_0,
      ).toStrictEqual({
        isHidden: true,
      })
    })
  })

  describe('when parameters.mrf is absent', () => {
    beforeEach(() => {
      stepParameters = {}
    })

    it('should not apply MRF filtering', async () => {
      const executionStep = createExecutionStep({
        field1: {
          question: 'Name?',
          answer: 'Alice',
          fieldType: 'textfield',
          order: 1,
        },
        field2: {
          question: 'Email?',
          answer: 'alice@example.com',
          fieldType: 'textfield',
          order: 2,
        },
      })

      const result = (await getDataOutMetadata(executionStep))!

      // Both fields should be visible with normal metadata
      expect(result.fields.field1.question).toStrictEqual(
        expect.objectContaining({
          type: 'text',
          label: expect.stringContaining('Question'),
        }),
      )
      expect(result.fields.field2.question).toStrictEqual(
        expect.objectContaining({
          type: 'text',
          label: expect.stringContaining('Question'),
        }),
      )
    })
  })
})

describe('getDataOutMetadata - children field numbering', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    answerStepQueries()
  })

  afterEach(() => {
    stepQueries.restore()
    vi.restoreAllMocks()
  })

  // order is the position in the submission. getDataOutMetadata overwrites it.
  const childSubfield = (attr: string, order: number, childIndex = 0) => ({
    question: `[MyInfo] Child ${childIndex + 1} ${attr}`,
    answer: 'value',
    fieldType: 'children',
    order,
  })

  it('gives every subfield of a children field the same question number', async () => {
    const executionStep = createExecutionStep({
      field1: {
        question: 'Q1',
        answer: 'A1',
        fieldType: 'textfield',
        order: 1,
      },
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 2),
      childrenbirthrecords_ch1_childrace_0: childSubfield('Race', 3),
      childrenbirthrecords_ch1_childtype_0: childSubfield('Record type', 4),
      field2: {
        question: 'Q2',
        answer: 'A2',
        fieldType: 'textfield',
        order: 5,
      },
    })

    const result = await getDataOutMetadata(executionStep)

    expect(
      result!.fields.childrenbirthrecords_ch1_childname_0.question.label,
    ).toBe('Question 2.1')
    expect(
      result!.fields.childrenbirthrecords_ch1_childrace_0.question.label,
    ).toBe('Question 2.2')
    expect(
      result!.fields.childrenbirthrecords_ch1_childtype_0.question.label,
    ).toBe('Question 2.3')
    // the whole children field consumes a single question number
    expect(result!.fields.field2.question.label).toBe('Question 3')
  })

  it('labels each subfield answer with its own N.x number', async () => {
    const executionStep = createExecutionStep({
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 1),
      childrenbirthrecords_ch1_childtype_0: childSubfield('Record type', 2),
    })

    const result = await getDataOutMetadata(executionStep)

    expect(
      result!.fields.childrenbirthrecords_ch1_childname_0.answer.label,
    ).toBe('1.1. [MyInfo] Child 1 Name')
    expect(
      result!.fields.childrenbirthrecords_ch1_childtype_0.answer.label,
    ).toBe('1.2. [MyInfo] Child 1 Record type')
  })

  it('sorts each subfield answer directly below its own question', async () => {
    const executionStep = createExecutionStep({
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 1),
      childrenbirthrecords_ch1_childrace_0: childSubfield('Race', 2),
      field2: {
        question: 'Q2',
        answer: 'A2',
        fieldType: 'textfield',
        order: 3,
      },
    })

    const result = await getDataOutMetadata(executionStep)

    const name = result!.fields.childrenbirthrecords_ch1_childname_0
    const race = result!.fields.childrenbirthrecords_ch1_childrace_0

    expect(name.question.order).toBeLessThan(name.answer.order)
    expect(name.answer.order).toBeLessThan(race.question.order)
    expect(race.question.order).toBeLessThan(race.answer.order)
    // the group never bleeds into the next question number
    expect(race.answer.order).toBeLessThan(result!.fields.field2.question.order)
  })

  it('numbers two children fields separately', async () => {
    const executionStep = createExecutionStep({
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 1),
      childrenbirthrecords_ch2_childname_0: childSubfield('Name', 2, 1),
    })

    const result = await getDataOutMetadata(executionStep)

    expect(
      result!.fields.childrenbirthrecords_ch1_childname_0.question.label,
    ).toBe('Question 1.1')
    expect(
      result!.fields.childrenbirthrecords_ch2_childname_0.question.label,
    ).toBe('Question 2.1')
  })

  it('keeps both children of a legacy multi-child field under one number', async () => {
    const executionStep = createExecutionStep({
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 1),
      childrenbirthrecords_ch1_childname_1: childSubfield('Name', 2, 1),
      field2: {
        question: 'Q2',
        answer: 'A2',
        fieldType: 'textfield',
        order: 9,
      },
    })

    const result = await getDataOutMetadata(executionStep)

    expect(
      result!.fields.childrenbirthrecords_ch1_childname_0.question.label,
    ).toBe('Question 1.1')
    expect(
      result!.fields.childrenbirthrecords_ch1_childname_1.question.label,
    ).toBe('Question 1.2')
    expect(result!.fields.field2.question.label).toBe('Question 2')
  })

  it('numbers a children field normally when its key is not a subfield key', async () => {
    const executionStep = createExecutionStep({
      ch1: {
        question: 'Child records',
        answer: 'raw',
        fieldType: 'children',
        order: 1,
      },
      field2: {
        question: 'Q2',
        answer: 'A2',
        fieldType: 'textfield',
        order: 2,
      },
    })

    const result = await getDataOutMetadata(executionStep)

    expect(result!.fields.ch1.question.label).toBe('Question 1')
    expect(result!.fields.field2.question.label).toBe('Question 2')
  })

  it('sorts a section after every subfield of the children field above it', async () => {
    const executionStep = createExecutionStep({
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 1),
      childrenbirthrecords_ch1_childrace_0: childSubfield('Race', 2),
      childrenbirthrecords_ch1_childtype_0: childSubfield('Record type', 3),
      section1: { question: 'Declaration', fieldType: 'section', order: 4 },
      field2: {
        question: 'Q2',
        answer: 'A2',
        fieldType: 'textfield',
        order: 5,
      },
    })

    const result = await getDataOutMetadata(executionStep)

    const lastSubfieldOrder =
      result!.fields.childrenbirthrecords_ch1_childtype_0.answer.order

    expect(result!.fields.section1.question.order).toBeGreaterThan(
      lastSubfieldOrder,
    )
    // the section still belongs to the children field's question number
    expect(result!.fields.section1.question.order).toBeLessThan(
      result!.fields.field2.question.order,
    )
  })

  it('keeps numbering a section normally when a question follows the children field', async () => {
    const executionStep = createExecutionStep({
      childrenbirthrecords_ch1_childname_0: childSubfield('Name', 1),
      field2: {
        question: 'Q2',
        answer: 'A2',
        fieldType: 'textfield',
        order: 2,
      },
      section1: { question: 'Declaration', fieldType: 'section', order: 3 },
    })

    const result = await getDataOutMetadata(executionStep)

    expect(result!.fields.section1.question.order).toBeCloseTo(2.001, 5)
  })
})
