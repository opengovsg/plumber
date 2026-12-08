import { createServer, type Server } from 'http'
import { type AddressInfo, isIP } from 'net'

import type { IGlobalVariable } from '@plumber/types'
import type { InternalAxiosRequestConfig } from 'axios'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import createHttpClient from '@/helpers/http-client'

import app from '../..'
import makeRequestAction from '../../actions/http-request'
import checkUrls, { normalizeHostname } from '../../common/check-urls'
import {
  DISALLOWED_IP_RESOLVED_ERROR,
  INVALID_URL_ERROR,
  RECURSIVE_WEBHOOK_ERROR,
} from '../../common/constants'

vi.mock('@/models/step', () => ({
  default: {
    query: () => ({
      findById: () => ({
        throwIfNotFound: vi.fn(() => ({ config: {} })),
      }),
    }),
  },
}))

// Mirrors http-client's removeBaseUrlForAbsoluteUrls, which runs before checkUrls.
const configFor = (url: string): InternalAxiosRequestConfig => {
  const parsed = new URL(url)

  return {
    baseURL: parsed.origin,
    url: parsed.pathname + parsed.search,
  } as InternalAxiosRequestConfig
}

const $stub = {} as IGlobalVariable

describe('checkUrls', () => {
  it.each([
    'http://[::1]:8080/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[fd00:ec2::254]/latest/meta-data/',
    'http://[fe80::1]/',
  ])('rejects private IPv6 literal %s', async (url) => {
    await expect(checkUrls($stub, configFor(url))).rejects.toThrow(
      DISALLOWED_IP_RESOLVED_ERROR,
    )
  })

  it.each(['https://plumber.gov.sg./', 'https://www.plumber.gov.sg./'])(
    'rejects Plumber hostname with trailing dot %s',
    async (url) => {
      await expect(checkUrls($stub, configFor(url))).rejects.toThrow(
        RECURSIVE_WEBHOOK_ERROR,
      )
    },
  )

  it('allows public IPv6 literal', async () => {
    const config = configFor('http://[2001:4860:4860::8888]/')
    await expect(checkUrls($stub, config)).resolves.toBe(config)
  })
})

// Brackets are only valid around an IPv6 address, so normalizeHostname must never see any other bracketed host.
describe('square brackets in hostname', () => {
  const rawConfig = (baseURL: string): InternalAxiosRequestConfig =>
    ({ baseURL, url: '/' }) as InternalAxiosRequestConfig

  it.each([
    'http://[127.0.0.1]',
    'http://[169.254.170.2]',
    'http://[8.8.8.8]:8080',
  ])('rejects bracketed IPv4 %s', async (baseURL) => {
    expect(() => new URL(baseURL)).toThrow()
    await expect(checkUrls($stub, rawConfig(baseURL))).rejects.toThrow(
      INVALID_URL_ERROR,
    )
  })

  it.each([
    'http://[example.com]',
    'https://[plumber.gov.sg]',
    'http://a[b]c',
    'http://exa[mple.com',
    'http://example].com',
    'http://[]',
    'http://[[::1]]',
  ])('rejects brackets in non-IPv6 hostname %s', async (baseURL) => {
    expect(() => new URL(baseURL)).toThrow()
    await expect(checkUrls($stub, rawConfig(baseURL))).rejects.toThrow(
      INVALID_URL_ERROR,
    )
  })

  it.each([
    ['http://[::1]', '::1'],
    ['http://[2001:4860:4860::8888]:443', '2001:4860:4860::8888'],
    ['http://[2001:DB8::1]', '2001:db8::1'],
    ['http://[::ffff:127.0.0.1]', '::ffff:7f00:1'],
  ])(
    'accepts bracketed IPv6 %s and strips the brackets',
    (baseURL, expected) => {
      const { hostname } = new URL(baseURL)
      expect(hostname).toBe(`[${expected}]`)

      const normalized = normalizeHostname(hostname)
      expect(normalized).toBe(expected)
      expect(isIP(normalized)).toBe(6)
    },
  )

  it('passes public bracketed IPv6 through checkUrls unchanged', async () => {
    const config = rawConfig('http://[2001:4860:4860::8888]:443')
    await expect(checkUrls($stub, config)).resolves.toStrictEqual({
      baseURL: 'http://[2001:4860:4860::8888]:443',
      url: '/',
    })
  })
})

// Runs the real action against a local server, so a pass proves no request lands.
describe('http request to IPv6 loopback', () => {
  let server: Server
  let port: number
  let hits: string[]
  let $: IGlobalVariable

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? '')
      res.end('internal-secret')
    })
    // '::' is dual-stack, so IPv4-mapped addresses also reach this server.
    await new Promise<void>((resolve) => server.listen(0, '::', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  beforeEach(() => {
    hits = []
    $ = {
      auth: { set: vi.fn(), data: {} },
      step: { id: 'step-id', parameters: { method: 'GET' } },
      setActionItem: vi.fn(),
      app,
    } as unknown as IGlobalVariable
    $.http = createHttpClient({
      $,
      baseURL: app.apiBaseUrl,
      beforeRequest: app.beforeRequest ?? [],
      requestErrorHandler: app.requestErrorHandler,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it.each(['[::1]', '[::ffff:127.0.0.1]'])(
    'blocks %s before connecting',
    async (host) => {
      $.step.parameters.url = `http://${host}:${port}/secret`

      await expect(makeRequestAction.run!($)).rejects.toThrow(
        DISALLOWED_IP_RESOLVED_ERROR,
      )
      expect(hits).toStrictEqual([])
      expect($.setActionItem).not.toHaveBeenCalled()
    },
  )
})
