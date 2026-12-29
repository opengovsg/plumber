import type { IGlobalVariable, IJSONObject } from '@plumber/types'
import { DateTime } from 'luxon'
import { customAlphabet } from 'nanoid/async'

import logger from '@/helpers/logger'
import { COMMON_S3_MOCK_FOLDER_PREFIX } from '@/helpers/s3'

import { filterNric } from '../../auth/decrypt-form-response'
import {
  buildChildSubfieldKey,
  buildChildSubfieldQuestion,
  isChildSubfield,
  MYINFO_CHILD_SUBFIELD_MAP,
} from '../../common/myinfo-child-subfields'
import convertTableAnswerArrayToTableObject from '../../common/process-table-field'
import { getFormDetailsFromGlobalVariable } from '../../common/webhook-settings'

interface FormField {
  _id: string
  columns?: {
    _id: string
    title?: string
  }[]
  fieldType: string
  fieldOptions?: string[]
  othersRadioButton?: boolean
  childrenSubFields?: string[]
  myInfo?: { attr: string }
}

interface MockFormDetails {
  form: {
    form_fields: FormField[]
    responseMode: string
    workflow?: unknown[]
    isSubmitterIdCollectionEnabled: boolean
    authType?: string
    payments_field?: {
      enabled: boolean
      products: MockPaymentProduct[]
    }
  }
}

interface MockFieldResponse {
  fieldType: string
  question?: string
  answer?: unknown
  answerArray?: unknown[]
  filename?: string
  order?: number
  id?: string
}

interface MockSubmission {
  responses: Record<string, MockFieldResponse>
}

const myInfoSampleResponses: Record<string, string> = {
  regadd: '411 CHUA CHU KANG AVE 3, #12-3, SINGAPORE 238823',
  name: 'PHUA CHU KANG',
  passportnumber: 'E1234567X',
  vehno: 'SHA1234X',
  employment: 'PCK PTE LTD',
  marriagecertno: '123456789012345',
}

// Adapted from https://github.com/opengovsg/FormSG/blob/82c5ba6fff7e9628b6c32449148e89c0224e9ff5/shared/types/form/form.ts#L96
interface PaymentProduct {
  _id: string
  name: string
  description: string
  multi_qty: boolean
  min_qty: number
  max_qty: number
  amount_cents: number
}

type MockPaymentProduct = Pick<PaymentProduct, 'name' | 'amount_cents'>

export const MOCK_ATTACHMENT_FILENAME = 'plumber-logo.jpg'
export const MOCK_ATTACHMENT_FILE_PATH = `${COMMON_S3_MOCK_FOLDER_PREFIX}${MOCK_ATTACHMENT_FILENAME}`
const MOCK_NRIC = 'S1234568B'
const MOCK_UEN = '201612345A'

const generateVerifiedSubmitterInfoData = (
  authType: string | undefined,
  $: IGlobalVariable,
): Record<string, Record<string, string>> => {
  switch (authType) {
    case 'SGID': // deprecated
    case 'SGID_MyInfo': // deprecated
    case 'SP': // deprecated
    case 'MyInfo': {
      const filteredNric = filterNric($, MOCK_NRIC)

      if (filteredNric === null) {
        // Real decryption drops NRIC keys under "Remove", leaving no verified info.
        return {}
      }

      // for backwards compatibility with old forms that were created with sgID authType,
      // we need to return both uinFin and sgidUinFin
      return {
        verifiedSubmitterInfo: {
          uinFin: filteredNric,
          sgidUinFin: filteredNric,
        },
      }
    }

    case 'CP': {
      // Real decryption never applies the NRIC filter to CorpPass keys.
      return {
        verifiedSubmitterInfo: {
          cpUid: MOCK_NRIC,
          cpUen: MOCK_UEN,
        },
      }
    }
  }

  return {}
}

const generateMockAddressData = (): string[] => [
  '51',
  'BRAS BASAH ROAD',
  'Lazada One',
  '#08-888',
  '189554',
]

/**
 * Example of how a children subfield response would look in prod
 * childrenbirthrecords_<childrecordFieldID>_childname_0: {
 *  question: 'Child 1 Name',
 *  answer: 'Jackson',
 *  fieldType: 'children',
 *  order: '6.1'
 * }
 */

const generateMockChildrenSubfieldResponses = (
  formField: FormField,
  order: number,
  childrenObjectIndex: number,
): Record<string, Record<string, string | number>> => {
  const responses: Record<string, Record<string, string | number>> = {}
  const childrenSubFields = formField.childrenSubFields ?? []

  for (let j = 0; j < childrenSubFields.length; j++) {
    const subfieldName = childrenSubFields[j]
    const subfieldId = buildChildSubfieldKey(formField._id, subfieldName, 0)

    responses[subfieldId] = {
      question: buildChildSubfieldQuestion(subfieldName, childrenObjectIndex),
      answer: isChildSubfield(subfieldName)
        ? MYINFO_CHILD_SUBFIELD_MAP[subfieldName].mockData
        : '',
      fieldType: 'children',
      order: `${order}.${j + 1}`,
    }
  }

  return responses
}

const generateMockPaymentData = (
  products: MockPaymentProduct[],
): IJSONObject => {
  // if there are no payment products, default to a mocked one
  const firstProduct: MockPaymentProduct =
    products.length > 0
      ? products[0]
      : {
          name: 'Test Product',
          amount_cents: 123,
        }

  // Only the amount and product service is ideally obtainable based on their form data
  return {
    paymentContent: {
      type: 'payment_charge',
      status: 'succeeded',
      payer: 'payer@open.gov.sg',
      url: 'https://form.gov.sg/api/v3/payments/abcde/12345/invoice/download',
      paymentIntent: 'pi_12345',
      amount: ((firstProduct.amount_cents ?? 0) / 100).toFixed(2),
      productService: firstProduct.name,
      dateTime: new Date().toISOString(),
      transactionFee: '0.05',
    },
  }
}

const patchMockData = (
  mockData: MockSubmission,
  formDetails: MockFormDetails,
  $: IGlobalVariable,
) => {
  const formFields = formDetails.form.form_fields

  const isMrf =
    formDetails.form.responseMode === 'multirespondent' &&
    // if the workflow is not set up, we treat it as a single respondent form
    (formDetails.form.workflow?.length ?? 0) > 0

  // for myinfo children fields
  const newChildrenSubfieldResponses = Object.create(null)
  let childrenObjectIndex = 0 // to support the rare case of multiple child records form fields similar to how FormSG does it

  for (let i = 0; i < formFields.length; i++) {
    if (mockData.responses[formFields[i]._id]) {
      // forcefully include all checkbox options in the correct order
      if (mockData.responses[formFields[i]._id].fieldType === 'checkbox') {
        mockData.responses[formFields[i]._id].answerArray =
          formFields[i].fieldOptions

        // include the others option if available
        if (formFields[i].othersRadioButton) {
          mockData.responses[formFields[i]._id].answerArray?.push(
            'Others: Sample Input',
          )
        }
      }

      // formsg payload doesnt contain this anyways, so we dont return in mock data
      // in mrf forms only, sections are also not returned in the payload
      if (
        mockData.responses[formFields[i]._id].fieldType === 'statement' ||
        mockData.responses[formFields[i]._id].fieldType === 'image' ||
        (isMrf && mockData.responses[formFields[i]._id].fieldType === 'section')
      ) {
        delete mockData.responses[formFields[i]._id]
        continue
      }

      if (mockData.responses[formFields[i]._id].fieldType === 'address') {
        mockData.responses[formFields[i]._id].answerArray =
          generateMockAddressData()
      }

      // myInfo fields that do not have a proper sample response
      const myInfoAttr = formFields[i].myInfo?.attr

      if (myInfoAttr && myInfoAttr in myInfoSampleResponses) {
        mockData.responses[formFields[i]._id].answer =
          myInfoSampleResponses[myInfoAttr]
      }

      if (mockData.responses[formFields[i]._id].fieldType === 'children') {
        const childrenField = formFields[i]

        // Generate new subfield responses with proper IDs for mapping
        const childrenResponses = generateMockChildrenSubfieldResponses(
          childrenField,
          i + 1,
          childrenObjectIndex,
        )

        Object.assign(newChildrenSubfieldResponses, childrenResponses)
        childrenObjectIndex += 1
        delete mockData.responses[formFields[i]._id] // remove the child records object after since it is giving a null from FormSG mock data
        continue
      }

      if (mockData.responses[formFields[i]._id].fieldType === 'attachment') {
        mockData.responses[formFields[i]._id].answer = MOCK_ATTACHMENT_FILE_PATH
        mockData.responses[formFields[i]._id].filename =
          MOCK_ATTACHMENT_FILENAME
      }

      const nricAnswer = mockData.responses[formFields[i]._id].answer

      if (
        mockData.responses[formFields[i]._id].fieldType === 'nric' &&
        typeof nricAnswer === 'string'
      ) {
        mockData.responses[formFields[i]._id].answer = filterNric($, nricAnswer)
      }

      if (mockData.responses[formFields[i]._id].fieldType === 'email') {
        if (!$.user) {
          throw new Error('Test run is missing the triggering user')
        }

        mockData.responses[formFields[i]._id].answer = $.user.email
      }

      // add a stringified version of the table data to the mock data
      if (mockData.responses[formFields[i]._id].fieldType === 'table') {
        const answerArray = mockData.responses[formFields[i]._id]
          .answerArray as string[][]

        const question = `${
          mockData.responses[formFields[i]._id].question
        } (${formFields[i].columns
          ?.map((column, index) => column?.title ?? `Col ${index + 1}`)
          .join(', ')})`

        mockData.responses[formFields[i]._id].question = question
        mockData.responses[formFields[i]._id].answer =
          convertTableAnswerArrayToTableObject(question, answerArray)
      }

      // These are not returned by the API, so we need to add them manually
      if (
        mockData.responses[formFields[i]._id].fieldType === 'country_region'
      ) {
        mockData.responses[formFields[i]._id].answer = 'SINGAPORE'
      }

      if (mockData.responses[formFields[i]._id].fieldType === 'signature') {
        mockData.responses[formFields[i]._id].answer = 'Signature captured'
      }

      mockData.responses[formFields[i]._id].order = i + 1
      mockData.responses[formFields[i]._id].id = undefined
    }
  }

  // Add children subfield responses with proper IDs for mapping
  Object.assign(mockData.responses, newChildrenSubfieldResponses)

  // There's actually no need to return since it's modifying in place
  return mockData
}

const getMockData = async ($: IGlobalVariable, formSchema: MockFormDetails) => {
  const { formId } = getFormDetailsFromGlobalVariable($)

  try {
    const { data } = await $.http.get('/v3/forms/:formId/sample-submission', {
      urlPathParams: {
        formId,
      },
    })

    // generate bson-objectid using nanoid to avoid extra dependency
    const hexAlphabets = '0123456789abcdef'
    const idLength = 24
    const generateIdAsync = customAlphabet(hexAlphabets, idLength)

    // this modifies (in-place) some of the values that formsg provides
    patchMockData(data, formSchema, $)

    return {
      fields: data.responses,
      submissionId: await generateIdAsync(),
      submissionTime: DateTime.now().toISO(),
      formId,
      ...(formSchema.form.isSubmitterIdCollectionEnabled &&
        generateVerifiedSubmitterInfoData(formSchema.form.authType, $)),
      ...(formSchema.form.payments_field?.enabled &&
        generateMockPaymentData(formSchema.form.payments_field.products)),
    }
  } catch (error) {
    logger.error('Mock data generation error', {
      error,
      formId,
    })
    throw new Error(
      'Unable to generate mock form data. Please make an actual submission to proceed.',
      { cause: error },
    )
  }
}

export default getMockData
