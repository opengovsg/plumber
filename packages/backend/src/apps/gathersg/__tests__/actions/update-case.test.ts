import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import app from '../../..'
import { makeHttpError } from '../../../../../test/utils/make-http-error'
import updateCaseAction from '../../actions/update-case'
import * as attachment from '../../common/attachment'

const MOCK_RESPONSE = {
  traceId: 'trace-123456789',
}

const MOCK_CASE_UUID = '1234567890abcdefghijkl' // have to be 22 characters long
const MOCK_CASE_STATUS = 'PENDING'
const MOCK_CASE_FIELDS = [
  { field: 'name', fieldType: 'string', value: 'Peter Parker' },
  { field: 'age', fieldType: 'number', value: '30' },
  { field: 'notes', fieldType: 'null', value: '' },
]

const mocks = vi.hoisted(() => ({
  httpPatch: vi.fn(() => ({
    data: MOCK_RESPONSE,
  })),
  httpGet: vi.fn(() => ({
    data: { data: { fields: {} } },
  })),
}))

describe('update case', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      auth: {
        set: vi.fn(),
        data: {
          apiKey: 'sample-api-key',
        },
      },
      step: {
        id: '123',
        appKey: 'gathersg',
        position: 2,
        parameters: {
          caseUuid: MOCK_CASE_UUID,
          caseStatus: MOCK_CASE_STATUS,
          caseFields: MOCK_CASE_FIELDS,
        },
      },
      flow: {
        id: 'flow-id-123',
      },
      http: {
        patch: mocks.httpPatch,
        get: mocks.httpGet,
        post: vi.fn(async () => {
          throw new Error('search should not run for a case uuid')
        }),
      } as unknown as IGlobalVariable['http'],
      setActionItem: vi.fn(),
      app,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it("limits the attachments picker to GatherSG's per-field maximum", () => {
    const attachmentFields = updateCaseAction.arguments?.find(
      (field) => field.key === 'attachmentFields',
    )
    const attachmentsField =
      attachmentFields && 'subFields' in attachmentFields
        ? attachmentFields.subFields?.find(
            (field) => field.key === 'attachments',
          )
        : undefined
    expect(attachmentsField).toMatchObject({
      maxFiles: attachment.MAX_ATTACHMENTS_PER_FIELD,
    })
  })

  it('builds the payload correctly with all parameters', async () => {
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          name: 'Peter Parker',
          age: 30,
          notes: null,
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('builds the payload correctly with only case status (no fields)', async () => {
    $.step.parameters.caseStatus = MOCK_CASE_STATUS
    $.step.parameters.caseFields = []
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {},
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('builds the payload correctly with only case fields (no status)', async () => {
    delete $.step.parameters.caseStatus
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: {
          name: 'Peter Parker',
          age: 30,
          notes: null,
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('parses the raw response correctly', async () => {
    await updateCaseAction.run!($)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        traceId: MOCK_RESPONSE.traceId,
      },
    })
  })

  it('should throw step error for invalid regex case uuid', async () => {
    $.step.parameters.caseUuid = 'invalid-uuid-with-dashes'
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Please enter a valid case uuid or case ref',
    )
  })

  it('should throw step error for empty case uuid', async () => {
    $.step.parameters.caseUuid = ''
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Please do not leave the case uuid or case ref empty',
    )
  })

  it('skips search when the value is a case uuid', async () => {
    await updateCaseAction.run!($)

    expect($.http.post).not.toHaveBeenCalled()
  })

  it('searches by case ref and patches that case uuid', async () => {
    const httpPost = vi.fn(async () => ({
      data: {
        total: 1,
        data: [{ uuid: MOCK_CASE_UUID }],
      },
    }))
    $.http.post = httpPost as unknown as typeof $.http.post
    $.step.parameters.caseUuid = '261007-00001'

    await updateCaseAction.run!($)

    expect(httpPost).toHaveBeenCalledWith('/cases/search', {
      caseRefs: ['261007-00001'],
      page: 1,
      size: 10,
    })
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      expect.objectContaining({
        caseUuid: MOCK_CASE_UUID,
      }),
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('throws when a case ref matches more than one case', async () => {
    $.http.post = vi.fn(async () => ({
      data: {
        data: [{ uuid: MOCK_CASE_UUID }, { uuid: 'abcdefghijklmnopqrstuv' }],
      },
    })) as unknown as typeof $.http.post
    $.step.parameters.caseUuid = '261007-00001'
    mocks.httpPatch.mockClear()

    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'More than one case found for case ref 261007-00001',
    )
    expect(mocks.httpPatch).not.toHaveBeenCalled()
  })

  it('should throw step error for empty field', async () => {
    $.step.parameters.caseFields = [
      { field: '', fieldType: 'string', value: 'test' },
    ]
    await expect(updateCaseAction.run!($)).rejects.toThrow('Field empty')
  })

  it('should throw step error for duplicate fields', async () => {
    $.step.parameters.caseFields = [
      { field: 'name', fieldType: 'string', value: 'Peter' },
      { field: 'name', fieldType: 'string', value: 'Mary' },
    ]
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'name field is repeated',
    )
  })

  it('should throw step error for invalid number field type', async () => {
    $.step.parameters.caseFields = [
      { field: 'age', fieldType: 'number', value: 'not-a-number' },
    ]
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Invalid number type for field: age',
    )
  })

  it('should throw step error for case not found', async () => {
    const httpError = makeHttpError({
      data: {
        error: {
          code: 'RESOURCE_NOT_FOUND',
          message: 'Case not found',
        },
      },
      status: 400,
      statusText: 'Bad Request',
    })
    mocks.httpPatch.mockRejectedValueOnce(httpError)

    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Check that you have entered a valid case status.',
    )
  })

  it('should throw step error for invalid field value type', async () => {
    const httpError = makeHttpError({
      data: {
        error: {
          code: 'INVALID_INPUT',
          message: 'Invalid field value type',
          details: {
            fields: ['age', 'score'],
          },
        },
      },
      status: 422,
      statusText: 'Unprocessable Entity',
    })
    mocks.httpPatch.mockRejectedValueOnce(httpError)

    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Check these fields in your step: age, score. Make sure each has a value. If any is a Dropdown, Checkbox, or Radio Button, use a value that exactly matches an option in Ownself Gather. If any is an attachment field, keep the total files at or below the maximum configured in Ownself Gather.',
    )
  })

  it('should throw step error for insufficient permissions', async () => {
    const httpError = makeHttpError({
      data: {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Insufficient permissions to perform this action',
        },
      },
      status: 403,
      statusText: 'Forbidden',
    })
    mocks.httpPatch.mockRejectedValueOnce(httpError)

    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Insufficient permissions to perform this action',
    )
  })

  it('should throw generic step error for unknown error', async () => {
    const httpError = makeHttpError({
      data: {
        message: 'Unknown error',
      },
      status: 500,
      statusText: 'Internal Server Error',
    })
    mocks.httpPatch.mockRejectedValueOnce(httpError)

    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Please check that you have configured your step correctly',
    )
  })

  it('should handle null field type correctly', async () => {
    $.step.parameters.caseFields = [
      { field: 'deleted_at', fieldType: 'null', value: '' },
    ]
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          deleted_at: null,
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('builds the payload correctly with a valid email field', async () => {
    $.step.parameters.caseFields = [
      { field: 'email', fieldType: 'email', value: 'peter@example.com' },
    ]
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          email: 'peter@example.com',
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('should throw step error for invalid email field type', async () => {
    $.step.parameters.caseFields = [
      { field: 'email', fieldType: 'email', value: 'not-an-email' },
    ]
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'Invalid email for field: email',
    )
  })

  it('should handle mixed field types correctly', async () => {
    $.step.parameters.caseFields = [
      { field: 'name', fieldType: 'string', value: 'Bruce Wayne' },
      { field: 'age', fieldType: 'number', value: '25' },
      { field: 'is_active', fieldType: 'null', value: '' },
    ]
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          name: 'Bruce Wayne',
          age: 25,
          is_active: null,
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('builds the payload correctly with a checkbox field from a FormSG checkbox array', async () => {
    $.step.parameters.caseFields = [
      {
        field: 'categories',
        fieldType: 'checkbox',
        value: ['Housing', 'Finance'],
      },
    ]
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          categories: ['Housing', 'Finance'],
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('wraps a FormSG dropdown string into a dropdown array', async () => {
    $.step.parameters.caseFields = [
      { field: 'priority', fieldType: 'dropdown', value: 'High' },
    ]
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          priority: ['High'],
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('posts a radio field as a plain string', async () => {
    $.step.parameters.caseFields = [
      { field: 'severity', fieldType: 'radio', value: 'High' },
    ]
    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          severity: 'High',
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('should throw step error for an empty checkbox field', async () => {
    $.step.parameters.caseFields = [
      { field: 'categories', fieldType: 'checkbox', value: [] },
    ]
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'List value empty for field: categories',
    )
  })

  it('uploads attachments and merges uuids into the patch fields', async () => {
    const uploadSpy = vi
      .spyOn(attachment, 'uploadCaseAttachments')
      .mockResolvedValue(['file-uuid-1', 'file-uuid-2'])

    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: [
          's3:bucket:flow-id-123/a/one.png',
          's3:bucket:flow-id-123/a/two.png',
        ],
      },
    ]

    await updateCaseAction.run!($)

    expect(uploadSpy).toHaveBeenCalledWith({
      $,
      caseUuid: MOCK_CASE_UUID,
      field: 'photos',
      fieldType: 'attachment',
      s3Ids: [
        's3:bucket:flow-id-123/a/one.png',
        's3:bucket:flow-id-123/a/two.png',
      ],
    })
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: { photos: ['file-uuid-1', 'file-uuid-2'] },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it("appends uploaded attachments to the case's existing attachments", async () => {
    vi.spyOn(attachment, 'uploadCaseAttachments').mockResolvedValue([
      'new-uuid',
    ])
    mocks.httpGet.mockReturnValueOnce({
      data: {
        data: { fields: { photos: ['existing-uuid-1', 'existing-uuid-2'] } },
      },
    })

    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
    ]

    await updateCaseAction.run!($)

    expect(mocks.httpGet).toHaveBeenCalledWith('/cases/:caseUuid', {
      urlPathParams: { caseUuid: MOCK_CASE_UUID },
    })
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: { photos: ['existing-uuid-1', 'existing-uuid-2', 'new-uuid'] },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('replaces existing attachments when replaceExisting is true', async () => {
    vi.spyOn(attachment, 'uploadCaseAttachments').mockResolvedValue([
      'new-uuid',
    ])

    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: true,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
    ]

    await updateCaseAction.run!($)

    expect(mocks.httpGet).not.toHaveBeenCalled()
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: { photos: ['new-uuid'] },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('reads the case once, after all uploads, when several fields append', async () => {
    vi.spyOn(attachment, 'uploadCaseAttachments')
      .mockResolvedValueOnce(['photo-uuid'])
      .mockResolvedValueOnce(['doc-uuid'])
    mocks.httpGet.mockReturnValueOnce({
      data: {
        data: {
          fields: {
            photos: ['existing-photo'],
            supporting_documents: ['existing-doc'],
          },
        },
      },
    })

    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
      {
        field: 'supporting_documents',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/two.pdf'],
      },
    ]

    await updateCaseAction.run!($)

    // A single snapshot keeps the read-modify-write window as narrow as
    // possible, instead of reading once per field between uploads.
    expect(mocks.httpGet).toHaveBeenCalledTimes(1)
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: {
          photos: ['existing-photo', 'photo-uuid'],
          supporting_documents: ['existing-doc', 'doc-uuid'],
        },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('uploads attachments to multiple attachment fields in one run', async () => {
    const uploadSpy = vi
      .spyOn(attachment, 'uploadCaseAttachments')
      .mockResolvedValueOnce(['photo-uuid'])
      .mockResolvedValueOnce(['doc-uuid'])

    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
      {
        field: 'supporting_documents',
        replaceExisting: true,
        attachments: ['s3:bucket:flow-id-123/a/two.pdf'],
      },
    ]

    await updateCaseAction.run!($)

    expect(uploadSpy).toHaveBeenCalledTimes(2)
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: {
          photos: ['photo-uuid'],
          supporting_documents: ['doc-uuid'],
        },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('merges uploaded attachments alongside existing case fields', async () => {
    vi.spyOn(attachment, 'uploadCaseAttachments').mockResolvedValue([
      'file-uuid-1',
    ])

    // keep the default MOCK_CASE_FIELDS and add an attachment field
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
    ]

    await updateCaseAction.run!($)

    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          name: 'Peter Parker',
          age: 30,
          notes: null,
          photos: ['file-uuid-1'],
        },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('skips an attachment field whose attachments are empty, and still updates the rest of the case', async () => {
    const uploadSpy = vi.spyOn(attachment, 'uploadCaseAttachments')
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: [],
      },
    ]

    await updateCaseAction.run!($)

    expect(uploadSpy).not.toHaveBeenCalled()
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          name: 'Peter Parker',
          age: 30,
          notes: null,
        },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('skips an attachment field whose file variable resolved to an empty string', async () => {
    const uploadSpy = vi.spyOn(attachment, 'uploadCaseAttachments')
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        // What computeParameters leaves behind when the submission had no file
        // for the selected attachment variable.
        attachments: [''],
      },
    ]

    await updateCaseAction.run!($)

    expect(uploadSpy).not.toHaveBeenCalled()
    expect(mocks.httpGet).not.toHaveBeenCalled()
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          name: 'Peter Parker',
          age: 30,
          notes: null,
        },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('does not wipe existing attachments when a replace-mode field receives no attachments', async () => {
    const uploadSpy = vi.spyOn(attachment, 'uploadCaseAttachments')
    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: true,
        attachments: [''],
      },
    ]

    await updateCaseAction.run!($)

    expect(uploadSpy).not.toHaveBeenCalled()
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      { caseUuid: MOCK_CASE_UUID, fields: {} },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('uploads the fields that did receive attachments and skips the ones that did not', async () => {
    const uploadSpy = vi
      .spyOn(attachment, 'uploadCaseAttachments')
      .mockResolvedValue(['doc-uuid'])

    $.step.parameters.caseFields = []
    delete $.step.parameters.caseStatus
    $.step.parameters.attachmentFields = [
      { field: 'photos', replaceExisting: false, attachments: [''] },
      {
        field: 'supporting_documents',
        replaceExisting: true,
        attachments: ['s3:bucket:flow-id-123/a/two.pdf'],
      },
    ]

    await updateCaseAction.run!($)

    expect(uploadSpy).toHaveBeenCalledTimes(1)
    expect(uploadSpy).toHaveBeenCalledWith({
      $,
      caseUuid: MOCK_CASE_UUID,
      field: 'supporting_documents',
      fieldType: 'attachment',
      s3Ids: ['s3:bucket:flow-id-123/a/two.pdf'],
    })
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        fields: { supporting_documents: ['doc-uuid'] },
      },
      { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
    )
  })

  it('does not call the upload helper when no attachments are set', async () => {
    const uploadSpy = vi.spyOn(attachment, 'uploadCaseAttachments')
    await updateCaseAction.run!($)
    expect(uploadSpy).not.toHaveBeenCalled()
  })

  it('ignores leftover attachments when the attachment field is cleared', async () => {
    const uploadSpy = vi.spyOn(attachment, 'uploadCaseAttachments')
    $.step.parameters.attachmentFields = [
      {
        field: '',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
    ]
    await updateCaseAction.run!($)
    expect(uploadSpy).not.toHaveBeenCalled()
    expect(mocks.httpPatch).toHaveBeenCalledWith(
      '/cases/:caseUuid',
      {
        caseUuid: MOCK_CASE_UUID,
        status: MOCK_CASE_STATUS,
        fields: {
          name: 'Peter Parker',
          age: 30,
          notes: null,
        },
      },
      {
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
    )
  })

  it('throws when the same attachment field is repeated', async () => {
    $.step.parameters.attachmentFields = [
      {
        field: 'photos',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/one.png'],
      },
      {
        field: 'photos',
        replaceExisting: false,
        attachments: ['s3:bucket:flow-id-123/a/two.png'],
      },
    ]
    await expect(updateCaseAction.run!($)).rejects.toThrow(
      'photos attachment field is repeated',
    )
  })

  it('reports doesFileProcessing when attachmentFields contain files', () => {
    expect(
      updateCaseAction.doesFileProcessing?.({
        parameters: {
          attachmentFields: [
            {
              field: 'photos',
              replaceExisting: false,
              attachments: ['s3:bucket:flow-id-123/a/one.png'],
            },
          ],
        },
      } as never),
    ).toBe(true)
    expect(
      updateCaseAction.doesFileProcessing?.({
        parameters: { attachmentFields: [] },
      } as never),
    ).toBe(false)
  })

  describe('error kinds', () => {
    it.each([
      [
        'an empty checkbox list',
        {
          caseFields: [
            { field: 'categories', fieldType: 'checkbox', value: [] },
          ],
        },
      ],
      ['an empty case identifier', { caseUuid: '' }],
      ['an empty field name', { caseFields: [{ field: '', value: 'x' }] }],
    ])('tags %s as config', async (_label, parameters) => {
      Object.assign($.step.parameters, parameters)

      await expect(updateCaseAction.run!($)).rejects.toMatchObject({
        kind: 'config',
      })
      expect(mocks.httpPatch).not.toHaveBeenCalled()
    })

    it.each([
      ['case status', { caseStatus: null }],
      ['case field name', { caseFields: [{ field: null, value: 'x' }] }],
      [
        'attachment field name',
        {
          attachmentFields: [
            { field: null, attachments: ['s3:bucket:flow-id-123/a/one.png'] },
          ],
        },
      ],
    ])('tags a null %s as config', async (_label, parameters) => {
      Object.assign($.step.parameters, parameters)

      await expect(updateCaseAction.run!($)).rejects.toMatchObject({
        kind: 'config',
        message: expect.stringContaining(
          'Invalid input: expected string, received null',
        ),
      })
      expect(mocks.httpPatch).not.toHaveBeenCalled()
    })

    it('tags a PATCH response without traceId as internal', async () => {
      mocks.httpPatch.mockReturnValueOnce({ data: {} } as never)

      await expect(updateCaseAction.run!($)).rejects.toMatchObject({
        kind: 'internal',
      })
    })

    it('tags a 504 from the PATCH as third-party and keeps the cause', async () => {
      const error = makeHttpError({
        status: 504,
        data: '<html>Gateway Timeout</html>',
      })
      mocks.httpPatch.mockRejectedValueOnce(error as never)

      await expect(updateCaseAction.run!($)).rejects.toMatchObject({
        kind: 'third-party',
        cause: error,
      })
    })

    it('tags a non-HTTP failure as internal', async () => {
      vi.spyOn(attachment, 'uploadCaseAttachments').mockRejectedValueOnce(
        new Error('Invalid S3 ID'),
      )
      $.step.parameters.attachmentFields = [
        {
          field: 'photos',
          replaceExisting: true,
          attachments: ['s3:bucket:flow-id-123/a/one.png'],
        },
      ]

      await expect(updateCaseAction.run!($)).rejects.toMatchObject({
        kind: 'internal',
        message: expect.stringContaining("An error occurred: 'Invalid S3 ID'"),
      })
    })
  })
})
