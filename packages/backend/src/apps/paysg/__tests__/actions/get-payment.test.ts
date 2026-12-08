import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import app from '../..'
import { makeHttpError } from '../../../../../test/utils/make-http-error'
import getPaymentAction from '../../actions/get-payment'
import { MOCK_PAYMENT } from '../utils'

const mocks = vi.hoisted(() => ({
  httpGet: vi.fn(async () => ({
    data: MOCK_PAYMENT,
  })),
}))

describe('get payment', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = fromPartial<IGlobalVariable>({
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: {
          apiKey: 'paysg_stag_abcd',
          paymentServiceId: 'sample-payment-service-id',
        },
      },
      step: {
        id: 'herp-derp',
        appKey: 'paysg',
        key: 'getPayment',
        position: 2,
        parameters: {
          // Pre-fill some required fields
          paymentId: 'sample-payment-id',
        },
        version: 1,
      },
      http: fromPartial<IGlobalVariable['http']>({
        get: mocks.httpGet,
      }),
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      app,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it.each(['paysg_stag_abcd, paysg_live_abcd'])(
    'invokes the correct URL based on the API key and payment ID',
    async (apiKey) => {
      $.auth.data.apiKey = apiKey
      await getPaymentAction.run!($)

      expect(mocks.httpGet).toHaveBeenCalledWith(
        '/v1/payment-services/:paymentServiceId/payments/:paymentId',
        {
          urlPathParams: {
            paymentServiceId: 'sample-payment-service-id',
            paymentId: 'sample-payment-id',
          },
        },
      )
    },
  )

  it('parses the response correctly', async () => {
    await getPaymentAction.run!($)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        id: MOCK_PAYMENT.id,
        paymentUrl: MOCK_PAYMENT.payment_url,
        stripePaymentIntentId: MOCK_PAYMENT.stripe_payment_intent_id,
        paymentQrCodeUrl: MOCK_PAYMENT.payment_qr_code_url,
        amountInDollars: '11.30',
        amountInCents: 1130,
        paymentStatus: 'unpaid',
      },
    })
  })

  it('throws a config StepError when a field is invalid', async () => {
    $.step.parameters.paymentId = ' '

    await expect(getPaymentAction.run!($)).rejects.toMatchObject({
      kind: 'config',
    })
    expect(mocks.httpGet).not.toHaveBeenCalled()
  })

  it('throws an internal StepError when PaySG returns an unexpected response', async () => {
    mocks.httpGet.mockResolvedValueOnce({ data: { id: 123 } } as never)

    await expect(getPaymentAction.run!($)).rejects.toMatchObject({
      kind: 'internal',
      message: expect.stringContaining(
        'PaySG returned an unexpected response. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
      ),
    })
  })

  it.each([
    { status: 404, kind: 'config' },
    { status: 500, kind: 'third-party' },
    { status: 429, kind: 'internal' },
  ])(
    'throws a $kind StepError with the HttpError as cause on a $status response',
    async ({ status, kind }) => {
      const httpError = makeHttpError({ status })
      mocks.httpGet.mockRejectedValueOnce(httpError as never)

      await expect(getPaymentAction.run!($)).rejects.toMatchObject({
        kind,
        cause: httpError,
      })
    },
  )
})
