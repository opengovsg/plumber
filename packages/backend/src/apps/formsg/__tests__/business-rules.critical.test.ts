/**
 * Business-critical rules for FormSG:
 * 1. "Untrusted attachment URLs are rejected."
 * 2. "Dots in field IDs become underscores."
 * 3. "A later-stage MRF webhook never creates a new execution."
 * 5. "NRIC filter modes keep working until the team removes the feature."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * NRIC filtering is meant to be removed pending a team decision. Removing the
 * rule 5 tests needs the developer's sign-off.
 *
 * Rule 3's database tests and rule 4 live in `business-rules.critical.itest.ts`.
 */
import type { IGlobalVariable, IRequest } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'

import { decryptFormResponse } from '../auth/decrypt-form-response'
import { areAttachmentUrlsTrusted } from '../auth/trusted-attachment-urls'
import type {
  FormSchema,
  FormSchemaField,
  FormsgPayloadWorkflowContent,
} from '../common/types'
import { NricFilter } from '../triggers/new-submission'

type FormSgSdk = ReturnType<(typeof import('../common/form-env'))['getSdk']>

const mocks = vi.hoisted(() => ({
  webhooksAuthenticate: vi.fn<FormSgSdk['webhooks']['authenticate']>(),
  cryptoDecrypt: vi.fn<FormSgSdk['crypto']['decrypt']>(),
  cryptoDecryptWithAttachments:
    vi.fn<FormSgSdk['crypto']['decryptWithAttachments']>(),
  cryptoV3Decrypt: vi.fn<FormSgSdk['cryptoV3']['decrypt']>(),
  consoleError:
    vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  consoleWarn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  consoleInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  getSdk: vi.fn<(typeof import('../common/form-env'))['getSdk']>(),
  parseFormEnv: vi.fn<(typeof import('../common/form-env'))['parseFormEnv']>(
    () => 'prod',
  ),
  storeAttachmentInS3: vi.fn<
    (typeof import('../auth/helpers/store-attachment-in-s3'))['default']
  >(() => Promise.resolve('mock-s3-id')),
  fetchFormSchema:
    vi.fn<
      (typeof import('../triggers/new-submission/fetch-form-schema'))['fetchFormSchema']
    >(),
  decryptFormAttachmentsV3OrV4: vi.fn<
    (typeof import('../auth/decrypt-form-attachments-v3-or-v4'))['decryptFormAttachmentsV3OrV4']
  >(() => Promise.resolve({})),
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    error: mocks.consoleError,
    warn: mocks.consoleWarn,
    info: mocks.consoleInfo,
  },
}))

vi.mock('../common/form-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../common/form-env')>()
  // A real SDK keeps getSdk's full type. Only its crypto and signature calls are replaced.
  const sdk = actual.getSdk('prod')
  sdk.webhooks.authenticate = mocks.webhooksAuthenticate
  sdk.crypto.decrypt = mocks.cryptoDecrypt
  sdk.crypto.decryptWithAttachments = mocks.cryptoDecryptWithAttachments
  sdk.cryptoV3.decrypt = mocks.cryptoV3Decrypt
  mocks.getSdk.mockReturnValue(sdk)

  return { getSdk: mocks.getSdk, parseFormEnv: mocks.parseFormEnv }
})

vi.mock('../auth/helpers/store-attachment-in-s3', () => ({
  default: mocks.storeAttachmentInS3,
}))

vi.mock('../triggers/new-submission/fetch-form-schema', () => ({
  fetchFormSchema: mocks.fetchFormSchema,
}))

vi.mock('../auth/decrypt-form-attachments-v3-or-v4', () => ({
  decryptFormAttachmentsV3OrV4: mocks.decryptFormAttachmentsV3OrV4,
}))

const SUCCESS_DECRYPT_RESPONSE = {
  verified: true,
  internalId: 'submissionId',
}

// Only form_fields and responseMode are read. 'encrypt' keeps the single-respondent path.
const formSchema = (formFields: FormSchemaField[]): FormSchema => ({
  form: {
    _id: 'formId123',
    title: 'MRF form',
    publicKey: 'publicKey',
    responseMode: 'encrypt',
    status: 'PUBLIC',
    authType: 'NIL',
    isSubmitterIdCollectionEnabled: false,
    form_fields: formFields,
  },
})

const MOCK_WORKFLOW: FormsgPayloadWorkflowContent['workflow'] = [
  {
    _id: 'step-0-id',
    edit: ['field1'],
    step_name: 'Step 1',
    workflow_type: 'static',
  },
  {
    _id: 'step-1-id',
    edit: ['field2'],
    step_name: 'Step 2',
    workflow_type: 'static',
  },
  {
    _id: 'step-2-id',
    edit: ['field3'],
    step_name: 'Step 3',
    workflow_type: 'static',
  },
]

const makeWorkflowContent = (
  workflowStep: number,
): FormsgPayloadWorkflowContent => ({
  workflow: MOCK_WORKFLOW,
  workflowStep,
  submittedSteps: [
    {
      isApproval: false,
      submittedAt: '2023-07-06T10:26:27.505Z',
    },
  ],
})

// IGlobalVariable.request is optional, but every test here goes through the
// webhook path where it is always present.
type GlobalVariableWithRequest = IGlobalVariable & { request: IRequest }

const makeGlobalVariable = (): GlobalVariableWithRequest =>
  ({
    request: {
      query: {
        formId: 'something',
      } as Record<string, string>,
      headers: {
        'x-formsg-signature': 'signature',
      } as Record<string, string>,
      body: {
        data: {
          submissionId: 'submissionId',
          formId: 'formId123',
          created: '2023-07-06T10:26:27.505Z',
          version: 3,
        },
      },
    } as IRequest,
    auth: {
      set: vi.fn<GlobalVariableWithRequest['auth']['set']>(),
      data: {
        formId: 'something',
        privateKey: 'secretkey',
      },
    },
    step: {
      id: '123',
      appKey: apps.formsg.key,
      key: 'newSubmission',
      position: 0,
      parameters: {
        nricFilter: undefined,
      },
      version: 1,
    },
    flow: {
      id: 'flowid',
      userId: 'userid',
      hasFileProcessingActions: false,
      name: 'test flow',
      isActive: true,
    },
    user: {
      id: 'userid',
      email: 'test-email@open.gov.sg',
      createdAt: `${Date.now()}`,
      updatedAt: `${Date.now()}`,
    },
    app: apps.formsg,
  }) as unknown as GlobalVariableWithRequest

let $: GlobalVariableWithRequest

beforeEach(() => {
  // An empty schema takes the same path as a fetch that found no fields.
  mocks.fetchFormSchema.mockResolvedValue(formSchema([]))
  $ = makeGlobalVariable()
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

// Rule 1
const TRUSTED_PROD_URL =
  'https://s3.ap-southeast-1.amazonaws.com/attachments.form.gov.sg/6878bfa1f4c0afec0b00d66c/3717b2ffb126e8d78c78acd3c0742939f03ea0e3/123'

const TRUSTED_STAGING_URL =
  'https://s3.ap-southeast-1.amazonaws.com/attachments.stg.form.gov.sg/6878bfa1f4c0afec0b00d66c/3717b2ffb126e8d78c78acd3c0742939f03ea0e3/123'

const TRUSTED_UAT_URL =
  'https://s3.ap-southeast-1.amazonaws.com/attachments.uat.form.gov.sg/6878bfa1f4c0afec0b00d66c/3717b2ffb126e8d78c78acd3c0742939f03ea0e3/123'

describe(areAttachmentUrlsTrusted, () => {
  it('accepts an empty map', () => {
    expect(areAttachmentUrlsTrusted({}, 'prod')).toBe(true)
  })

  it('accepts FormSG bucket URLs for the prod env', () => {
    expect(
      areAttachmentUrlsTrusted(
        {
          attachField1: TRUSTED_PROD_URL,
          attachField2: `${TRUSTED_PROD_URL}?X-Amz-Signature=abc`,
        },
        'prod',
      ),
    ).toBe(true)
  })

  it('accepts FormSG bucket URLs for the staging env', () => {
    expect(
      areAttachmentUrlsTrusted({ attachField1: TRUSTED_STAGING_URL }, 'stg'),
    ).toBe(true)
  })

  it('accepts FormSG bucket URLs for the uat env', () => {
    expect(
      areAttachmentUrlsTrusted({ attachField1: TRUSTED_UAT_URL }, 'uat'),
    ).toBe(true)
  })

  it.each([
    ['a staging URL against the prod env', TRUSTED_STAGING_URL, 'prod'],
    ['a uat URL against the prod env', TRUSTED_UAT_URL, 'prod'],
    ['a prod URL against the staging env', TRUSTED_PROD_URL, 'stg'],
    ['a uat URL against the staging env', TRUSTED_UAT_URL, 'stg'],
    ['a prod URL against the uat env', TRUSTED_PROD_URL, 'uat'],
    ['a staging URL against the uat env', TRUSTED_STAGING_URL, 'uat'],
  ] as const)('rejects %s', (_label, url, formEnv) => {
    expect(areAttachmentUrlsTrusted({ attachField1: url }, formEnv)).toBe(false)
  })

  it.each([
    [
      'plain http',
      'http://s3.ap-southeast-1.amazonaws.com/attachments.form.gov.sg/a',
    ],
    ['the EC2 metadata service', 'http://169.254.169.254/latest/meta-data/'],
    ['an internal host', 'https://plumber.svc.cluster.local/a'],
    [
      'userinfo host confusion',
      'https://s3.ap-southeast-1.amazonaws.com@evil.test/attachments.form.gov.sg/a',
    ],
    [
      'a host suffix match',
      'https://s3.ap-southeast-1.amazonaws.com.evil.test/attachments.form.gov.sg/a',
    ],
    [
      'a non-default port',
      'https://s3.ap-southeast-1.amazonaws.com:8080/attachments.form.gov.sg/a',
    ],
    [
      'another bucket',
      'https://s3.ap-southeast-1.amazonaws.com/other-bucket/a',
    ],
    [
      'traversal out of the bucket',
      'https://s3.ap-southeast-1.amazonaws.com/attachments.form.gov.sg/../other-bucket/a',
    ],
    ['a malformed URL', 'not-a-url'],
    ['an empty string', ''],
  ])('rejects %s', (_label, untrustedUrl) => {
    expect(
      areAttachmentUrlsTrusted({ attachField1: untrustedUrl }, 'prod'),
    ).toBe(false)
  })

  it('rejects the whole map when only one URL is untrusted', () => {
    expect(
      areAttachmentUrlsTrusted(
        {
          attachField1: TRUSTED_PROD_URL,
          attachField2: 'https://plumber.svc.cluster.local/a',
        },
        'prod',
      ),
    ).toBe(false)
  })
})

// Rule 1
describe('decrypt form response - untrusted attachment URLs', () => {
  it('should return verified: false when an attachment URL uses the prod prefix for a staging form', async () => {
    $.flow.hasFileProcessingActions = true
    mocks.parseFormEnv.mockReturnValueOnce('stg')
    $.request.body.data.attachmentDownloadUrls = {
      attachField1:
        'https://s3.ap-southeast-1.amazonaws.com/attachments.form.gov.sg/123',
    }

    mocks.cryptoV3Decrypt.mockReturnValueOnce({
      submissionSecretKey: 'mock-secret-key',
      responses: {
        attachField1: {
          fieldType: 'attachment',
          answer: { answer: 'myfile.pdf' },
        },
      },
      verified: undefined,
    })

    const result = await decryptFormResponse($)

    expect(result).toStrictEqual({ verified: false, internalId: null })
    expect(mocks.decryptFormAttachmentsV3OrV4).not.toHaveBeenCalled()
  })

  it('should return verified: false without downloading when an attachment URL is untrusted', async () => {
    $.flow.hasFileProcessingActions = true
    $.request.body.data.attachmentDownloadUrls = {
      attachField1:
        'https://s3.ap-southeast-1.amazonaws.com/attachments.form.gov.sg/123',
      attachField2: 'https://plumber.svc.cluster.local/a',
    }

    mocks.cryptoV3Decrypt.mockReturnValueOnce({
      submissionSecretKey: 'mock-secret-key',
      responses: {
        attachField1: {
          fieldType: 'attachment',
          answer: { answer: 'myfile.pdf' },
        },
      },
      verified: undefined,
    })

    const result = await decryptFormResponse($)

    expect(result).toStrictEqual({ verified: false, internalId: null })
    expect(mocks.decryptFormAttachmentsV3OrV4).not.toHaveBeenCalled()
    expect(mocks.consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'formsg-untrusted-attachment-url',
        submissionId: 'submissionId',
        attachmentDownloadUrls: {
          attachField1:
            'https://s3.ap-southeast-1.amazonaws.com/attachments.form.gov.sg/123',
          attachField2: 'https://plumber.svc.cluster.local/a',
        },
      }),
    )
  })
})

// Rules 2 and 5
describe.each([
  { hasFileProcessingActions: true },
  { hasFileProcessingActions: false },
])(
  'decrypt form response - v1 field parsing',
  ({ hasFileProcessingActions }) => {
    const mockDecryptedSubmission = (
      submission: NonNullable<ReturnType<FormSgSdk['crypto']['decrypt']>>,
    ) =>
      hasFileProcessingActions
        ? mocks.cryptoDecryptWithAttachments.mockResolvedValueOnce({
            attachments: {},
            content: submission,
          })
        : mocks.cryptoDecrypt.mockReturnValueOnce(submission)

    beforeEach(() => {
      delete $.request.body.data.version
      $.flow.hasFileProcessingActions = hasFileProcessingActions
    })

    it('should parse form fields and replace dots with underscores in keys', async () => {
      mockDecryptedSubmission({
        responses: [
          {
            _id: 'question1.field.answer',
            fieldType: 'textarea',
            question: 'What do you eat for breakfast?',
            answer: 'i eat lorem dimsum for breakfast',
          },
          {
            _id: 'question2.field.answer',
            fieldType: 'mobile',
            question: 'What is your mobile number?',
            answer: '+6591234567',
          },
        ],
      })
      await expect(decryptFormResponse($)).resolves.toStrictEqual(
        SUCCESS_DECRYPT_RESPONSE,
      )
      expect($.request!.body).toStrictEqual(
        expect.objectContaining({
          fields: {
            question1_field_answer: {
              fieldType: 'textarea',
              question: 'What do you eat for breakfast?',
              answer: 'i eat lorem dimsum for breakfast',
              order: 1,
            },
            question2_field_answer: {
              fieldType: 'mobile',
              question: 'What is your mobile number?',
              answer: '+6591234567',
              order: 2,
            },
          },
        }),
      )
      expect($.request!.headers).toBeUndefined()
      expect($.request!.query).toBeUndefined()
    })

    it('should replace dots with underscores in MyInfo children subfield keys', async () => {
      mockDecryptedSubmission({
        responses: [
          {
            _id: 'childrenbirthrecords.abc.childdateofbirth.0',
            fieldType: 'children',
            question: 'Child Date of birth',
            answer: '31/03/2017',
          },
          {
            _id: 'childrenbirthrecords.abc.childname.0',
            fieldType: 'children',
            question: 'Child Name',
            answer: 'John Doe',
          },
          {
            _id: 'question2.field.answer',
            fieldType: 'mobile',
            question: 'What is your mobile number?',
            answer: '+6591234567',
          },
        ],
      })
      await expect(decryptFormResponse($)).resolves.toStrictEqual(
        SUCCESS_DECRYPT_RESPONSE,
      )
      expect($.request!.body).toStrictEqual(
        expect.objectContaining({
          fields: {
            childrenbirthrecords_abc_childdateofbirth_0: {
              fieldType: 'children',
              question: 'Child Date of birth',
              answer: '31/03/2017',
              order: 1,
            },
            childrenbirthrecords_abc_childname_0: {
              fieldType: 'children',
              question: 'Child Name',
              answer: 'John Doe',
              order: 2,
            },
            question2_field_answer: {
              fieldType: 'mobile',
              question: 'What is your mobile number?',
              answer: '+6591234567',
              order: 3,
            },
          },
        }),
      )
      expect($.request!.headers).toBeUndefined()
      expect($.request!.query).toBeUndefined()
    })

    // Rule 5
    describe('nric filter', () => {
      beforeEach(() => {
        mockDecryptedSubmission({
          responses: [
            {
              _id: 'question1',
              fieldType: 'nric',
              question: 'what is your mom nric?',
              answer: 'T2927502A',
            },
            {
              _id: 'question2',
              fieldType: 'mobile',
              question: 'What is your mobile number?',
              answer: '+6591234567',
            },
            {
              _id: 'question3',
              fieldType: 'nric',
              question: 'what is your nric?',
              answer: 'S9943670J',
            },
          ],
          verified: {
            uinFin: 'S1234567A',
            cpUid: 'U987654323PLUMBER',
          },
        })
      })

      it.each([
        { label: 'unset', nricFilter: undefined },
        { label: 'none', nricFilter: NricFilter.None },
      ])(
        'should handle nric filter - do nothing ($label)',
        async ({ nricFilter }) => {
          $.step.parameters.nricFilter = nricFilter
          await expect(decryptFormResponse($)).resolves.toStrictEqual(
            SUCCESS_DECRYPT_RESPONSE,
          )
          expect($.request!.body).toStrictEqual(
            expect.objectContaining({
              fields: {
                question1: {
                  fieldType: 'nric',
                  question: 'what is your mom nric?',
                  answer: 'T2927502A',
                  order: 1,
                },
                question2: {
                  fieldType: 'mobile',
                  question: 'What is your mobile number?',
                  answer: '+6591234567',
                  order: 2,
                },
                question3: {
                  fieldType: 'nric',
                  question: 'what is your nric?',
                  answer: 'S9943670J',
                  order: 3,
                },
              },
              verifiedSubmitterInfo: {
                uinFin: 'S1234567A',
                sgidUinFin: 'S1234567A',
                cpUid: 'U987654323PLUMBER',
              },
            }),
          )
        },
      )

      it('it should handle nric filter - remove', async () => {
        $.step.parameters.nricFilter = NricFilter.Remove
        await expect(decryptFormResponse($)).resolves.toStrictEqual(
          SUCCESS_DECRYPT_RESPONSE,
        )
        expect($.request!.body).toStrictEqual(
          expect.objectContaining({
            fields: {
              question2: {
                fieldType: 'mobile',
                question: 'What is your mobile number?',
                answer: '+6591234567',
                order: 2,
              },
            },
            verifiedSubmitterInfo: {
              cpUid: 'U987654323PLUMBER',
            },
          }),
        )
      })

      it('it should handle nric filter - hash', async () => {
        $.step.parameters.nricFilter = NricFilter.Hash
        await expect(decryptFormResponse($)).resolves.toStrictEqual(
          SUCCESS_DECRYPT_RESPONSE,
        )
        expect($.request!.body).toStrictEqual(
          expect.objectContaining({
            fields: {
              question1: {
                fieldType: 'nric',
                question: 'what is your mom nric?',
                answer: '+tkgnmGuaq7shFQoAIDQr8IqjWzrKE2bqyBDtJWhsYQ=',
                order: 1,
              },
              question2: {
                fieldType: 'mobile',
                question: 'What is your mobile number?',
                answer: '+6591234567',
                order: 2,
              },
              question3: {
                fieldType: 'nric',
                question: 'what is your nric?',
                answer: 'dDl7XRvFci/Zd0KXj961RP9mMHAC0LlopcMAcZlja1Q=',
                order: 3,
              },
            },
            verifiedSubmitterInfo: {
              uinFin: 'Z1cImQNbDXdmOaeS2roacWNxH7MbJC75OiEeYOjSbRo=',
              sgidUinFin: 'Z1cImQNbDXdmOaeS2roacWNxH7MbJC75OiEeYOjSbRo=',
              cpUid: 'U987654323PLUMBER',
            },
          }),
        )
      })

      it('it should handle nric filter - mask', async () => {
        $.step.parameters.nricFilter = NricFilter.Mask
        await expect(decryptFormResponse($)).resolves.toStrictEqual(
          SUCCESS_DECRYPT_RESPONSE,
        )
        expect($.request!.body).toStrictEqual(
          expect.objectContaining({
            fields: {
              question1: {
                fieldType: 'nric',
                question: 'what is your mom nric?',
                answer: 'xxxxx502A',
                order: 1,
              },
              question2: {
                fieldType: 'mobile',
                question: 'What is your mobile number?',
                answer: '+6591234567',
                order: 2,
              },
              question3: {
                fieldType: 'nric',
                question: 'what is your nric?',
                answer: 'xxxxx670J',
                order: 3,
              },
            },
            verifiedSubmitterInfo: {
              uinFin: 'xxxxx567A',
              sgidUinFin: 'xxxxx567A',
              cpUid: 'U987654323PLUMBER',
            },
          }),
        )
      })
    })

    // Rule 5
    describe('nric filter - lowercase input', () => {
      beforeEach(() => {
        mockDecryptedSubmission({
          responses: [
            {
              _id: 'question1',
              fieldType: 'nric',
              question: 'what is your mom nric?',
              answer: 't2927502a',
            },
          ],
        })
      })

      it('uppercases the NRIC when no filter is set', async () => {
        await decryptFormResponse($)

        expect($.request.body.fields.question1.answer).toBe('T2927502A')
      })

      it('hashes a lowercase NRIC the same as its uppercase form', async () => {
        $.step.parameters.nricFilter = NricFilter.Hash

        await decryptFormResponse($)

        expect($.request.body.fields.question1.answer).toBe(
          '+tkgnmGuaq7shFQoAIDQr8IqjWzrKE2bqyBDtJWhsYQ=',
        )
      })

      it('masks a lowercase NRIC in uppercase', async () => {
        $.step.parameters.nricFilter = NricFilter.Mask

        await decryptFormResponse($)

        expect($.request.body.fields.question1.answer).toBe('xxxxx502A')
      })
    })
  },
)

// Rule 3: a later stage takes the sub-trigger path instead of creating an execution.
describe('decrypt form response - MRF stage routing', () => {
  it('should return isSubtrigger: true and set workflowContent when workflowStep is 1', async () => {
    const workflowContent = makeWorkflowContent(1)
    $.request.body.data.workflowContent = workflowContent
    mocks.cryptoV3Decrypt.mockReturnValueOnce({
      submissionSecretKey: 'mock-secret-key',
      responses: {},
      verified: undefined,
    })

    const result = await decryptFormResponse($)

    expect(result).toStrictEqual({
      verified: true,
      internalId: 'submissionId',
      isSubtrigger: true,
      subtriggerData: {
        type: 'mrf',
        mrfStepId: 'step-1-id',
      },
    })
    expect($.request.body.workflowContent).toStrictEqual(workflowContent)
  })

  it('should return correct mrfStepId from workflow array for workflowStep 2', async () => {
    const workflowContent = makeWorkflowContent(2)
    $.request.body.data.workflowContent = workflowContent
    mocks.cryptoV3Decrypt.mockReturnValueOnce({
      submissionSecretKey: 'mock-secret-key',
      responses: {},
      verified: undefined,
    })

    const result = await decryptFormResponse($)

    expect(result).toStrictEqual(
      expect.objectContaining({
        isSubtrigger: true,
        subtriggerData: {
          type: 'mrf',
          mrfStepId: 'step-2-id',
        },
      }),
    )
  })
})

// Rule 5
describe('decrypt form response - MRF NRIC filter', () => {
  it('should apply the NRIC filter to step-suffixed uinFin keys', async () => {
    $.step.parameters.nricFilter = NricFilter.Mask
    $.request.body.data.workflowContent = makeWorkflowContent(1)
    mocks.cryptoV3Decrypt.mockReturnValueOnce({
      submissionSecretKey: 'mock-secret-key',
      responses: {},
      verified: { 'uinFin (Step 1)': 'S1234567A' },
    })

    await decryptFormResponse($)

    expect($.request.body.verifiedSubmitterInfo).toStrictEqual({
      uinFin: 'xxxxx567A',
      sgidUinFin: 'xxxxx567A',
    })
  })
})
