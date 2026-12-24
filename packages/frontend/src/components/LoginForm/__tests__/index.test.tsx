// @vitest-environment jsdom
import { ApolloError } from '@apollo/client'
import { GraphQLError } from 'graphql'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LOGIN_REJECTED } from '@/config/errors'

import LoginForm, { isExpectedLoginError } from '..'

const mutations = vi.hoisted(() => ({
  REQUEST_OTP: vi.fn(),
  VERIFY_OTP: vi.fn(),
}))

vi.mock('@apollo/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@apollo/client')>()),
  useMutation: (document: 'REQUEST_OTP' | 'VERIFY_OTP') => [
    mutations[document],
    { loading: false },
  ],
}))
vi.mock('@/graphql/mutations/request-otp', () => ({
  REQUEST_OTP: 'REQUEST_OTP',
}))
vi.mock('@/graphql/mutations/verify-otp', () => ({ VERIFY_OTP: 'VERIFY_OTP' }))
vi.mock('@/contexts/LaunchDarkly', async () => ({
  LaunchDarklyContext: (await import('react')).createContext({
    error: null,
    getFlagValue: () => null,
  }),
}))
vi.mock('@/hooks/useResponseHeaders', () => ({
  useResponseHeaders: () => ({}),
}))
vi.mock('../EmailInput', () => ({ default: () => <div data-step="email" /> }))
vi.mock('../OtpInput', () => ({ default: () => <div data-step="otp" /> }))

// Mirrors the GraphQL error payload the backend sends for an expected login failure.
const loginRejected = (message: string) =>
  new ApolloError({
    graphQLErrors: [
      Object.assign(new GraphQLError(message), { code: LOGIN_REJECTED }),
    ],
  })

let container: HTMLDivElement
let root: Root
const unhandledRejections: unknown[] = []
const onUnhandledRejection = (reason: unknown) => {
  unhandledRejections.push(reason)
}

const currentStep = () =>
  container.querySelector('[data-step]')?.getAttribute('data-step')

async function submit() {
  await act(async () => {
    container
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  unhandledRejections.length = 0
  process.on('unhandledRejection', onUnhandledRejection)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<LoginForm />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  process.off('unhandledRejection', onUnhandledRejection)
  vi.resetAllMocks()
})

describe('LoginForm', () => {
  it('stays on the email step when requesting an OTP is rejected', async () => {
    mutations.REQUEST_OTP.mockRejectedValueOnce(
      loginRejected('Email is invalid or not whitelisted.'),
    )

    await submit()

    expect(mutations.REQUEST_OTP).toHaveBeenCalledOnce()
    expect(unhandledRejections).toEqual([])
    expect(currentStep()).toBe('email')
  })

  it('stays on the OTP step when verifying the OTP is rejected', async () => {
    mutations.REQUEST_OTP.mockResolvedValueOnce({})
    mutations.VERIFY_OTP.mockRejectedValueOnce(loginRejected('Invalid OTP'))

    await submit()
    expect(currentStep()).toBe('otp')
    await submit()

    expect(mutations.VERIFY_OTP).toHaveBeenCalledOnce()
    expect(unhandledRejections).toEqual([])
    expect(currentStep()).toBe('otp')
  })
})

describe('isExpectedLoginError', () => {
  it('accepts login rejections', () => {
    expect(isExpectedLoginError(loginRejected('Invalid OTP'))).toBeTruthy()
  })

  it('rejects gateway errors, email delivery failures and non-Apollo errors', () => {
    const gatewayError = new ApolloError({
      networkError: Object.assign(new Error('502 Bad Gateway'), {
        statusCode: 502,
      }),
    })
    const emailDeliveryError = new ApolloError({
      graphQLErrors: [
        Object.assign(
          new GraphQLError('An error has occurred: Error sending email.'),
          { code: 'INTERNAL_SERVER_ERROR' },
        ),
      ],
    })

    expect(isExpectedLoginError(gatewayError)).toBe(false)
    expect(isExpectedLoginError(emailDeliveryError)).toBe(false)
    expect(isExpectedLoginError(new Error('Unexpected failure'))).toBe(false)
  })
})
