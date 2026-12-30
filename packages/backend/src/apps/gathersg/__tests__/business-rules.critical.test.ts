/**
 * Business-critical rules for Ownself Gather:
 * 1. "the loop guard rejects payloads with no user email"
 * 2. "an empty attachment list is never PATCHed"
 * 3. "append mode keeps existing files"
 */
import crypto from 'node:crypto'

import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZodSafeParseError } from 'zod'

import appConfig from '@/config/app'

import app from '../..'
import updateCaseAction from '../actions/update-case'
import { decryptResponse } from '../auth/decrypt-response'
import schema from '../auth/schema'
import * as attachment from '../common/attachment'

const MOCK_CASE_UUID = '1234567890abcdefghijkl' // have to be 22 characters long
const MOCK_CASE_STATUS = 'PENDING'

const MOCK_CASE_FIELDS = [
  { field: 'name', fieldType: 'string', value: 'Peter Parker' },
  { field: 'age', fieldType: 'number', value: '30' },
  { field: 'notes', fieldType: 'null', value: '' },
]

const mocks = vi.hoisted(() => ({
  httpPatch: vi.fn<IGlobalVariable['http']['patch']>(),
  httpGet: vi.fn<IGlobalVariable['http']['get']>(),
}))

describe('rule 1: the loop guard rejects payloads with no user email', () => {
  describe('accepts a user email or a listed exception', () => {
    it('accepts updatedBy with email and name', () => {
      const result = schema.safeParse({
        updatedBy: {
          email: 'user@example.com',
          name: 'John Doe',
        },
      })

      expect(result.success).toBe(true)
    })

    it('accepts createdBy with email and name', () => {
      const result = schema.safeParse({
        createdBy: {
          email: 'user@example.com',
          name: 'Jane Doe',
        },
      })

      expect(result.success).toBe(true)
    })

    it('accepts FormSG createdBy without email when formsg data is present', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
        formsg: {
          formId: '64abc123def456',
          submissionId: 'sub-789xyz',
        },
      })

      expect(result.success).toBe(true)
    })

    it('accepts the email-sourced createdBy sentinel (name/role/uuid all "Email"/"email") without a createdBy.email field', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'Email',
          role: 'email',
          uuid: 'email',
        },
      })

      expect(result.success).toBe(true)
    })
  })

  describe('rejects a payload with no user email', () => {
    it('rejects updatedBy without email', () => {
      const result = schema.safeParse({
        updatedBy: {
          name: 'John Doe',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects createdBy without email when not FormSG', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'Regular User',
        },
      })

      expect(result.success).toBe(false)

      const { issues } = (result as ZodSafeParseError<unknown>).error
      expect(
        issues.some((i) => i.message.includes('createdBy.email is required')),
      ).toBe(true)
    })

    it('rejects when both updatedBy and createdBy exist but updatedBy has no email', () => {
      const result = schema.safeParse({
        updatedBy: {
          name: 'Updater',
        },
        createdBy: {
          email: 'creator@example.com',
          name: 'Creator',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects empty object (neither updatedBy nor createdBy)', () => {
      const result = schema.safeParse({})
      expect(result.success).toBe(false)
    })

    it('rejects null values', () => {
      const result = schema.safeParse({
        updatedBy: null,
        createdBy: null,
      })

      expect(result.success).toBe(false)
    })
  })

  describe('rejects a partial inbound-email sentinel', () => {
    it('rejects when uuid is missing (not the exact sentinel shape)', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'Email',
          role: 'email',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects when name does not match "Email"', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'Not Email',
          role: 'email',
          uuid: 'email',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects when role does not match "email"', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'Email',
          role: 'user',
          uuid: 'email',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects when uuid does not match "email"', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'Email',
          role: 'email',
          uuid: 'some-real-uuid',
        },
      })

      expect(result.success).toBe(false)
    })
  })

  describe('rejects an incomplete FormSG exception', () => {
    it('rejects FormSG createdBy without formId', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
        formsg: {
          submissionId: 'submission-456',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects FormSG createdBy without submissionId', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
        formsg: {
          formId: 'form-123',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects FormSG createdBy with empty formId', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
        formsg: {
          formId: '',
          submissionId: 'submission-456',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects FormSG createdBy with empty submissionId', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
        formsg: {
          formId: 'form-123',
          submissionId: '',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects FormSG createdBy without formsg object', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
      })

      expect(result.success).toBe(false)
    })
  })
  describe('the webhook verifier applies the guard', () => {
    const WEBHOOK_URL = 'https://plumber.gov.sg/webhooks/flow-1'

    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
    })

    let originalPublicKey: string

    beforeEach(() => {
      originalPublicKey = appConfig.gathersg.publicKey
      appConfig.gathersg.publicKey = Buffer.from(
        publicKey.export({ type: 'spki', format: 'pem' }),
      ).toString('base64')
    })

    afterEach(() => {
      appConfig.gathersg.publicKey = originalPublicKey
    })

    const signedRequest = (data: Record<string, unknown>) => {
      const timestamp = 1_700_000_000

      const signature = crypto
        .sign(
          'sha256',
          Buffer.from(`${WEBHOOK_URL}.gathersg.${timestamp}`),
          privateKey,
        )
        .toString('base64')

      return {
        request: { body: { app: 'gathersg', data, signature, timestamp } },
        step: { parameters: {} },
        flow: { id: 'flow-1', isActive: true },
        webhookUrl: WEBHOOK_URL,
      } as unknown as IGlobalVariable
    }

    const caseData = {
      uuid: MOCK_CASE_UUID,
      updatedAt: '2026-12-17T00:00:00Z',
      fields: {},
    }

    it('verifies a signed payload with a user email', async () => {
      const result = await decryptResponse(
        signedRequest({
          ...caseData,
          updatedBy: { email: 'user@example.com', name: 'User' },
        }),
      )

      expect(result.verified).toBe(true)
    })

    it('rejects a signed payload with no user email', async () => {
      const result = await decryptResponse(
        signedRequest({ ...caseData, updatedBy: { name: 'Plumber' } }),
      )

      expect(result).toStrictEqual({ verified: false, internalId: null })
    })
  })
})

describe('updateCase attachment rules', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    mocks.httpPatch.mockResolvedValue({ data: { traceId: 'trace-123456789' } })
    mocks.httpGet.mockResolvedValue({ data: { data: { fields: {} } } })
    $ = {
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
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
        post: vi
          .fn<IGlobalVariable['http']['post']>()
          .mockRejectedValue(
            new Error('search should not run for a case uuid'),
          ),
      } as unknown as IGlobalVariable['http'],
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      app,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('rule 2: an empty attachment list is never PATCHed', () => {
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
  })

  describe('rule 3: append mode keeps existing files', () => {
    it("appends uploaded attachments to the case's existing attachments", async () => {
      vi.spyOn(attachment, 'uploadCaseAttachments').mockResolvedValue([
        'new-uuid',
      ])
      mocks.httpGet.mockResolvedValueOnce({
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
          fields: {
            photos: ['existing-uuid-1', 'existing-uuid-2', 'new-uuid'],
          },
        },
        { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
      )
    })

    it('appends when replaceExisting is not set', async () => {
      vi.spyOn(attachment, 'uploadCaseAttachments').mockResolvedValue([
        'new-uuid',
      ])
      mocks.httpGet.mockResolvedValueOnce({
        data: { data: { fields: { photos: ['existing-uuid-1'] } } },
      })

      $.step.parameters.caseFields = []
      delete $.step.parameters.caseStatus
      $.step.parameters.attachmentFields = [
        {
          field: 'photos',
          attachments: ['s3:bucket:flow-id-123/a/one.png'],
        },
      ]

      await updateCaseAction.run!($)

      expect(mocks.httpPatch).toHaveBeenCalledWith(
        '/cases/:caseUuid',
        {
          caseUuid: MOCK_CASE_UUID,
          fields: { photos: ['existing-uuid-1', 'new-uuid'] },
        },
        { urlPathParams: { caseUuid: MOCK_CASE_UUID } },
      )
    })
  })
})
