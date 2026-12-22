import { afterEach, describe, expect, it, vi } from 'vitest'

// Each test re-imports app.ts, which would otherwise re-run dotenv and restore
// the .env-example placeholders on top of the stubbed values.
vi.mock('dotenv', () => ({ config: () => ({}) }))

const SES_ENV_KEYS = [
  'SES_FROM_ADDRESS',
  'SES_REGION',
  'SES_ACCESS_KEY_ID',
  'SES_SECRET_ACCESS_KEY',
] as const

type SesEnv = Partial<Record<(typeof SES_ENV_KEYS)[number], string>>

const VALID_SES_FROM_ADDRESS = 'noreply@plumber.gov.sg'

const loadSesConfig = async (env: SesEnv) => {
  const envWithDefaults: SesEnv = {
    SES_FROM_ADDRESS: VALID_SES_FROM_ADDRESS,
    ...env,
  }
  for (const key of SES_ENV_KEYS) {
    vi.stubEnv(key, envWithDefaults[key])
  }

  vi.resetModules()
  const { default: appConfig } =
    (await import('@/config/app/index.js')) as unknown as typeof import('@/config/app/index.js')

  return appConfig.ses
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('appConfig.ses', () => {
  describe('from address and region', () => {
    it('reads both from the environment', async () => {
      const ses = await loadSesConfig({
        SES_FROM_ADDRESS: 'alerts@plumber.gov.sg',
        SES_REGION: 'ap-southeast-1',
      })

      expect(ses.fromAddress).toBe('alerts@plumber.gov.sg')
      expect(ses.region).toBe('ap-southeast-1')
    })

    it('does not fall back to a hardcoded region', async () => {
      const ses = await loadSesConfig({})

      expect(ses.region).toBeUndefined()
    })

    it('rejects a missing from address', async () => {
      await expect(
        loadSesConfig({ SES_FROM_ADDRESS: undefined }),
      ).rejects.toThrow(
        'SES_FROM_ADDRESS environment variable needs to be set!',
      )
    })

    it.each([
      'noreply@agency.gov.sg',
      'noreply@plumber.gov.sg.evil.com',
      'noreply@notplumber.gov.sg',
    ])('rejects %s because it is not on @plumber.gov.sg', async (address) => {
      await expect(
        loadSesConfig({ SES_FROM_ADDRESS: address }),
      ).rejects.toThrow('must end with @plumber.gov.sg')
    })

    it.each(['NoReply@plumber.gov.sg', 'noreply@Plumber.gov.sg'])(
      'rejects %s because it is not lowercase',
      async (address) => {
        await expect(
          loadSesConfig({ SES_FROM_ADDRESS: address }),
        ).rejects.toThrow('must be lowercase')
      },
    )

    it('rejects a value that is not an email address', async () => {
      await expect(
        loadSesConfig({ SES_FROM_ADDRESS: 'plumber.gov.sg' }),
      ).rejects.toThrow('SES_FROM_ADDRESS is invalid')
    })
  })

  describe('explicit credentials', () => {
    it('sets credentials when both the access key and the secret are given', async () => {
      const ses = await loadSesConfig({
        SES_ACCESS_KEY_ID: 'AKIAVAPT',
        SES_SECRET_ACCESS_KEY: 'vapt-secret',
      })

      expect(ses.credentials).toStrictEqual({
        accessKeyId: 'AKIAVAPT',
        secretAccessKey: 'vapt-secret',
      })
    })

    // Leaving credentials unset is what makes the SDK fall back to the default
    // provider chain (SSO/task role), so a half-configured pair must not
    // produce a partial credentials object.
    it('leaves credentials unset when neither is given', async () => {
      const ses = await loadSesConfig({})

      expect(ses.credentials).toBeUndefined()
    })

    it('leaves credentials unset when only the access key is given', async () => {
      const ses = await loadSesConfig({ SES_ACCESS_KEY_ID: 'AKIAVAPT' })

      expect(ses.credentials).toBeUndefined()
    })

    it('leaves credentials unset when only the secret is given', async () => {
      const ses = await loadSesConfig({ SES_SECRET_ACCESS_KEY: 'vapt-secret' })

      expect(ses.credentials).toBeUndefined()
    })
  })
})

describe('appConfig.launchDarklyOffline', () => {
  const loadOffline = async (appEnv: string, offline: string | undefined) => {
    vi.stubEnv('APP_ENV', appEnv)
    vi.stubEnv('LAUNCH_DARKLY_OFFLINE', offline)
    vi.resetModules()
    const { default: appConfig } =
      (await import('@/config/app/index.js')) as unknown as typeof import('@/config/app/index.js')

    return appConfig.launchDarklyOffline
  }

  it('is on in development when the flag is true', async () => {
    expect(await loadOffline('development', 'true')).toBe(true)
  })

  it('is off in development without the flag', async () => {
    expect(await loadOffline('development', undefined)).toBe(false)
  })

  it.each(['prod', 'staging', 'uat', 'test'])(
    'is off in %s even when the flag is true',
    async (appEnv) => {
      expect(await loadOffline(appEnv, 'true')).toBe(false)
    },
  )
})
