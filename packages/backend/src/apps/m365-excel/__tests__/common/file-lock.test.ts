import type { IGlobalVariable } from '@plumber/types'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getLockKey } from '../../common/file-lock'

const mocks = vi.hoisted(() => ({
  getTenant: vi.fn(),
  loggerError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/config/app-env-vars/m365'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/app-env-vars/m365')>()),
  getM365TenantInfo: mocks.getTenant,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.loggerError,
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  },
}))

const VALID_AUTH_DATA = { tenantKey: 'sg-govt', folderId: 'FOLDER' }

const makeGlobalVariable = (
  fileId?: string,
  authData: unknown = VALID_AUTH_DATA,
): IGlobalVariable =>
  fromAny({
    step: { parameters: fileId ? { fileId } : {} },
    auth: { data: authData },
  })

describe('m365-excel getLockKey', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getTenant.mockReturnValue({ id: 'TENANT-1' })
  })

  it('derives <tenant>:<fileId> for a file-bound action', async () => {
    await expect(getLockKey(makeGlobalVariable('file-xyz'))).resolves.toBe(
      'TENANT-1:file-xyz',
    )
  })

  it('returns null when there is no fileId (nothing to lock)', async () => {
    await expect(getLockKey(makeGlobalVariable())).resolves.toBeNull()
  })

  it.each([
    ['missing', null],
    ['malformed', { tenantKey: 'nope', folderId: 'FOLDER' }],
  ])(
    'returns null without logging when the auth data is %s',
    async (_, authData) => {
      await expect(
        getLockKey(makeGlobalVariable('file-xyz', authData)),
      ).resolves.toBeNull()
      expect(mocks.loggerError).not.toHaveBeenCalled()
    },
  )

  it('returns null when the tenant lookup fails', async () => {
    mocks.getTenant.mockImplementation(() => {
      throw new Error('no tenant info')
    })
    await expect(getLockKey(makeGlobalVariable('file-xyz'))).resolves.toBeNull()
  })
})
