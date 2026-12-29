import { createPrivateKey, generateKeyPairSync } from 'node:crypto'

import { custom, generators, Issuer, TokenSet } from 'openid-client'
import type { IdTokenClaims } from 'openid-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SSO_ISSUER = 'https://one.gov.sg/api/auth'

const ssoIssuer = new Issuer({
  issuer: SSO_ISSUER,
  authorization_endpoint: `${SSO_ISSUER}/oauth2/authorize`,
  token_endpoint: `${SSO_ISSUER}/oauth2/token`,
})

// Builds real clients for the real issuer, so the test sees each client's construction arguments.
const buildSsoClient = vi.fn<Issuer['Client']>()

// oxlint-disable-next-line eslint/prefer-arrow-callback -- the source calls the mock with `new`, which an arrow function rejects.
buildSsoClient.mockImplementation(function buildClient(...args) {
  return new ssoIssuer.Client(...args)
})

// Discovery fetches the issuer's metadata over the network.
const discoveredIssuer = (issuer: string): Issuer => ({
  metadata: { issuer },
  Client: buildSsoClient,
  FAPI1Client: ssoIssuer.FAPI1Client,
  [custom.http_options]: ssoIssuer[custom.http_options],
})

// claims() decodes the id_token payload without verifying it.
const tokenSetWithClaims = (claims: IdTokenClaims): TokenSet =>
  new TokenSet({
    id_token: [
      'e30',
      Buffer.from(JSON.stringify(claims)).toString('base64url'),
      '',
    ].join('.'),
  })

const { privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})

const TEST_PRIVATE_KEY_PEM = TEST_PRIVATE_KEY.export({
  type: 'pkcs8',
  format: 'pem',
}) as string

const TEST_PRIVATE_JWK = createPrivateKey({
  key: TEST_PRIVATE_KEY_PEM,
  format: 'pem',
}).export({ format: 'jwk' })

vi.mock('@/config/app', () => ({
  default: {
    webAppUrl: 'http://localhost:3001',
    isDev: true,
    sessionSecretKey: 'sample-app-secret-key',
    sso: {
      clientId: 'plumber-test',
      privateKeyPem: TEST_PRIVATE_KEY_PEM,
      issuer: 'https://one.gov.sg/api/auth',
    },
  },
}))

const spyOnOpenIdClient = () => {
  vi.spyOn(generators, 'state').mockReturnValue('generated-state')
  vi.spyOn(generators, 'nonce').mockReturnValue('generated-nonce')
  vi.spyOn(generators, 'codeVerifier').mockReturnValue('generated-verifier')
  vi.spyOn(generators, 'codeChallenge').mockReturnValue('generated-challenge')

  return {
    discover: vi
      .spyOn(Issuer, 'discover')
      .mockResolvedValue(discoveredIssuer(SSO_ISSUER)),
    authorizationUrl: vi.spyOn(ssoIssuer.Client.prototype, 'authorizationUrl'),
    // The real callback exchanges the code with the token endpoint over the network.
    callback: vi
      .spyOn(ssoIssuer.Client.prototype, 'callback')
      .mockResolvedValue(
        tokenSetWithClaims({
          iss: 'https://one.gov.sg/api/auth',
          sub: 'officer@agency.gov.sg',
          aud: 'plumber-test',
          exp: 1,
          iat: 1,
          nonce: 'generated-nonce',
          email: 'officer@agency.gov.sg',
        }),
      ),
  }
}

let openIdClient: ReturnType<typeof spyOnOpenIdClient>

describe('SsoClient', () => {
  beforeEach(() => {
    openIdClient = spyOnOpenIdClient()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    buildSsoClient.mockClear()
    vi.resetModules()
  })

  it('builds the authorize URL from discovery with PKCE S256 and openid email', async () => {
    const { ssoClient } = await import('../sso-client.js')
    const result = await ssoClient.createAuthorizationRequest()

    expect(openIdClient.authorizationUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'openid email',
        code_challenge_method: 'S256',
        code_challenge: 'generated-challenge',
        nonce: 'generated-nonce',
        state: 'generated-state',
      }),
    )
    expect(result.transaction).toStrictEqual({
      state: 'generated-state',
      nonce: 'generated-nonce',
      codeVerifier: 'generated-verifier',
    })
  })

  it('rejects a discovery document whose issuer is not the configured issuer', async () => {
    openIdClient.discover.mockResolvedValue(
      discoveredIssuer('https://one.gov.sg'),
    )

    const { ssoClient } = await import('../sso-client.js')

    await expect(ssoClient.createAuthorizationRequest()).rejects.toThrow(
      'SSO discovery issuer mismatch',
    )
    expect(buildSsoClient).not.toHaveBeenCalled()
  })

  it('authenticates with private_key_jwt using the configured private JWK', async () => {
    const { ssoClient } = await import('../sso-client.js')
    await ssoClient.createAuthorizationRequest()

    expect(buildSsoClient).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'plumber-test',
        token_endpoint_auth_method: 'private_key_jwt',
        token_endpoint_auth_signing_alg: 'RS256',
      }),
      { keys: [TEST_PRIVATE_JWK] },
    )
    expect(buildSsoClient.mock.calls[0][0]).not.toHaveProperty('client_secret')
  })

  it('passes nonce, state, and code_verifier checks to client.callback', async () => {
    const { ssoClient } = await import('../sso-client.js')
    await ssoClient.createAuthorizationRequest()

    await ssoClient.callback({
      code: 'code',
      state: 'generated-state',
      iss: 'https://one.gov.sg/api/auth',
      nonce: 'generated-nonce',
      codeVerifier: 'generated-verifier',
    })

    expect(openIdClient.callback).toHaveBeenCalledWith(
      'http://localhost:3001/login/sso/redirect',
      {
        code: 'code',
        state: 'generated-state',
        iss: 'https://one.gov.sg/api/auth',
      },
      {
        nonce: 'generated-nonce',
        state: 'generated-state',
        code_verifier: 'generated-verifier',
        response_type: 'code',
      },
    )
  })

  it('takes identity from the verified id_token and rejects query iss mismatches', async () => {
    const { ssoClient } = await import('../sso-client.js')
    await ssoClient.createAuthorizationRequest()

    const identity = await ssoClient.callback({
      code: 'code',
      state: 'generated-state',
      iss: 'https://one.gov.sg/api/auth',
      nonce: 'generated-nonce',
      codeVerifier: 'generated-verifier',
    })

    expect(identity).toStrictEqual({
      sub: 'officer@agency.gov.sg',
      email: 'officer@agency.gov.sg',
    })

    await expect(
      ssoClient.callback({
        code: 'code',
        state: 'generated-state',
        iss: 'https://one.gov.sg',
        nonce: 'generated-nonce',
        codeVerifier: 'generated-verifier',
      }),
    ).rejects.toThrow('SSO issuer mismatch')
  })

  it('rejects when id_token claims.iss does not match the configured issuer', async () => {
    openIdClient.callback.mockResolvedValue(
      tokenSetWithClaims({
        iss: 'https://evil.example/auth',
        sub: 'officer@agency.gov.sg',
        aud: 'plumber-test',
        exp: 1,
        iat: 1,
        nonce: 'generated-nonce',
        email: 'officer@agency.gov.sg',
      }),
    )

    const { ssoClient } = await import('../sso-client.js')
    await ssoClient.createAuthorizationRequest()

    await expect(
      ssoClient.callback({
        code: 'code',
        state: 'generated-state',
        iss: 'https://one.gov.sg/api/auth',
        nonce: 'generated-nonce',
        codeVerifier: 'generated-verifier',
      }),
    ).rejects.toThrow('SSO issuer mismatch')
  })

  it('rejects multi-audience id_tokens', async () => {
    openIdClient.callback.mockResolvedValue(
      tokenSetWithClaims({
        iss: 'https://one.gov.sg/api/auth',
        sub: 'officer@agency.gov.sg',
        aud: ['plumber-test', 'another-client'],
        exp: 1,
        iat: 1,
        nonce: 'generated-nonce',
        email: 'officer@agency.gov.sg',
      }),
    )

    const { ssoClient } = await import('../sso-client.js')
    await ssoClient.createAuthorizationRequest()

    await expect(
      ssoClient.callback({
        code: 'code',
        state: 'generated-state',
        iss: 'https://one.gov.sg/api/auth',
        nonce: 'generated-nonce',
        codeVerifier: 'generated-verifier',
      }),
    ).rejects.toThrow('SSO audience mismatch')
  })

  it('rejects blank email claims', async () => {
    openIdClient.callback.mockResolvedValue(
      tokenSetWithClaims({
        iss: 'https://one.gov.sg/api/auth',
        sub: 'officer@agency.gov.sg',
        aud: 'plumber-test',
        exp: 1,
        iat: 1,
        nonce: 'generated-nonce',
        email: '   ',
      }),
    )

    const { ssoClient } = await import('../sso-client.js')
    await ssoClient.createAuthorizationRequest()

    await expect(
      ssoClient.callback({
        code: 'code',
        state: 'generated-state',
        iss: 'https://one.gov.sg/api/auth',
        nonce: 'generated-nonce',
        codeVerifier: 'generated-verifier',
      }),
    ).rejects.toThrow('SSO id_token missing email')
  })
})
