import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import getCaseAttachmentFields from '../../dynamic-data/get-case-attachment-fields'
import * as getCaseFields from '../../dynamic-data/get-case-fields'

const MOCK_CASE_UUID = '1234567890abcdefghijkl'

const DANGLING_CASE_UUID_VARIABLE =
  '{{step.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.uuid}}'

const mocks = vi.hoisted(() => ({
  httpGet: vi.fn(),
}))

describe('getCaseAttachmentFields', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = fromPartial<IGlobalVariable>({
      flow: { id: 'flow-id-123' },
      step: { parameters: { caseUuid: MOCK_CASE_UUID } },
      http: fromPartial<IGlobalVariable['http']>({ get: mocks.httpGet }),
    })

    // 1st call: GET /cases/:caseUuid -> case type uuid
    mocks.httpGet.mockResolvedValueOnce({
      data: { data: { type: { uuid: 'case-type-uuid' } } },
    })
    // 2nd call: GET /caseTypes/:caseTypeUuid -> fields
    mocks.httpGet.mockResolvedValueOnce({
      data: {
        data: {
          name: 'My Case Type',
          fields: [
            { name: 'full_name', type: 'string', optional: false },
            { name: 'photos', type: 'attachment', optional: true },
            { name: 'documents', type: 'attachment', optional: true },
          ],
        },
      },
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('returns only attachment-type fields', async () => {
    const result = await getCaseAttachmentFields.run($)
    expect(result).toStrictEqual({
      data: [
        { name: 'photos', value: 'photos' },
        { name: 'documents', value: 'documents' },
      ],
    })
  })

  it('returns empty data when no caseUuid', async () => {
    $.step.parameters.caseUuid = ''
    const result = await getCaseAttachmentFields.run($)
    expect(result).toStrictEqual({ data: [] })
    expect(mocks.httpGet).not.toHaveBeenCalled()
  })

  it('returns empty data when the caseUuid variable resolves to empty', async () => {
    $.step.parameters.caseUuid = DANGLING_CASE_UUID_VARIABLE
    vi.spyOn(getCaseFields, 'resolveCaseUuid').mockResolvedValue('')

    const result = await getCaseAttachmentFields.run($)

    expect(result).toStrictEqual({ data: [] })
    expect(mocks.httpGet).not.toHaveBeenCalled()
  })
})
