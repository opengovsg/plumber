import type { IGlobalVariable } from '@plumber/types'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getFormDetailsFromGlobalVariable: vi.fn<
    (typeof import('../../common/webhook-settings'))['getFormDetailsFromGlobalVariable']
  >(() => ({
    userEmail: 'user@open.gov.sg',
    webhookUrl: 'https://plumber.gov.sg/webhooks/flow-id',
    formId: 'form-id',
    env: 'prod',
  })),
  loggerError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: { error: mocks.loggerError },
}))

vi.mock(import('@/helpers/s3'), () => ({
  COMMON_S3_MOCK_FOLDER_PREFIX: 'mock/',
}))

vi.mock(import('../../common/webhook-settings'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFormDetailsFromGlobalVariable: mocks.getFormDetailsFromGlobalVariable,
}))

import { NricFilter } from '../../triggers/new-submission'
import getMockData from '../../triggers/new-submission/get-mock-data'

const CHILDREN_FIELD_ID = '69c1de89ce7be59aafa2f556'

const makeGlobalVariable = (sampleResponses: Record<string, unknown>) =>
  ({
    http: {
      get: vi
        .fn<IGlobalVariable['http']['get']>()
        .mockResolvedValue({ data: sampleResponses }),
    },
    user: { email: 'user@open.gov.sg' },
    step: { parameters: {} },
    flow: { id: 'flow-id' },
  }) as unknown as IGlobalVariable

const makeFormSchema = (childrenSubFields: string[]) => ({
  form: {
    responseMode: 'storage',
    isSubmitterIdCollectionEnabled: false,
    form_fields: [
      {
        _id: CHILDREN_FIELD_ID,
        fieldType: 'children',
        myInfo: { attr: 'childrenbirthrecords' },
        childrenSubFields,
      },
    ],
  },
})

describe('getMockData - MyInfo children fields', () => {
  it('keys every subfield the way a real submission is keyed', async () => {
    const $ = makeGlobalVariable({
      responses: {
        [CHILDREN_FIELD_ID]: { fieldType: 'children', answer: null },
      },
    })

    const result = await getMockData(
      $,
      makeFormSchema(['childname', 'childrace', 'childtype']),
    )

    expect(Object.keys(result.fields)).toStrictEqual([
      `childrenbirthrecords_${CHILDREN_FIELD_ID}_childname_0`,
      `childrenbirthrecords_${CHILDREN_FIELD_ID}_childrace_0`,
      `childrenbirthrecords_${CHILDREN_FIELD_ID}_childtype_0`,
    ])
    // the raw children object is dropped, FormSG returns null for it
    expect(result.fields[CHILDREN_FIELD_ID]).toBeUndefined()
  })

  it('mocks the new childtype subfield', async () => {
    const $ = makeGlobalVariable({
      responses: {
        [CHILDREN_FIELD_ID]: { fieldType: 'children', answer: null },
      },
    })

    const result = await getMockData($, makeFormSchema(['childtype']))

    expect(
      result.fields[`childrenbirthrecords_${CHILDREN_FIELD_ID}_childtype_0`],
    ).toStrictEqual({
      question: '[MyInfo] Child 1 Record type',
      answer: 'SPONSORED',
      fieldType: 'children',
      order: '1.1',
    })
  })

  it('still mocks the subfields the children v2 schema drops', async () => {
    const $ = makeGlobalVariable({
      responses: {
        [CHILDREN_FIELD_ID]: { fieldType: 'children', answer: null },
      },
    })

    const result = await getMockData(
      $,
      makeFormSchema(['childname', 'childsecondaryrace']),
    )

    expect(
      result.fields[`childrenbirthrecords_${CHILDREN_FIELD_ID}_childname_0`]
        .question,
    ).toBe('[MyInfo] Child 1 Name')
    expect(
      result.fields[
        `childrenbirthrecords_${CHILDREN_FIELD_ID}_childsecondaryrace_0`
      ].question,
    ).toBe(' Child 1 Secondary race')
  })

  it('falls back to the raw attribute for an unmapped subfield', async () => {
    const $ = makeGlobalVariable({
      responses: {
        [CHILDREN_FIELD_ID]: { fieldType: 'children', answer: null },
      },
    })

    const result = await getMockData($, makeFormSchema(['childfuturefield']))

    expect(
      result.fields[
        `childrenbirthrecords_${CHILDREN_FIELD_ID}_childfuturefield_0`
      ],
    ).toStrictEqual({
      question: ' Child 1 childfuturefield',
      answer: '',
      fieldType: 'children',
      order: '1.1',
    })
  })
})

describe('getMockData - verified submitter info', () => {
  const getVerifiedSubmitterInfo = async (
    authType: string,
    nricFilter: string,
  ) => {
    const $ = makeGlobalVariable({ responses: {} })
    $.step.parameters.nricFilter = nricFilter

    const result = await getMockData($, {
      form: {
        responseMode: 'storage',
        isSubmitterIdCollectionEnabled: true,
        authType,
        form_fields: [],
      },
    })

    return (result as { verifiedSubmitterInfo?: Record<string, string> })
      .verifiedSubmitterInfo
  }

  it.each([
    { nricFilter: NricFilter.None, uinFin: 'S1234568B' },
    { nricFilter: NricFilter.Mask, uinFin: 'xxxxx568B' },
  ])(
    'applies the $nricFilter NRIC filter to MyInfo uinFin',
    async ({ nricFilter, uinFin }) => {
      await expect(
        getVerifiedSubmitterInfo('MyInfo', nricFilter),
      ).resolves.toStrictEqual({
        uinFin,
        sgidUinFin: uinFin,
      })
    },
  )

  it('omits MyInfo verified info when the NRIC filter removes NRICs', async () => {
    await expect(
      getVerifiedSubmitterInfo('MyInfo', NricFilter.Remove),
    ).resolves.toBeUndefined()
  })

  it.each(Object.values(NricFilter))(
    'returns the unfiltered CorpPass UID with the %s NRIC filter',
    async (nricFilter) => {
      await expect(
        getVerifiedSubmitterInfo('CP', nricFilter),
      ).resolves.toStrictEqual({
        cpUid: 'S1234568B',
        cpUen: '201612345A',
      })
    },
  )
})
