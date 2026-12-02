import { IGlobalVariable } from '@plumber/types'
import { describe, expect, it, vi } from 'vitest'

import verifyCredentials from '../../auth/verify-credentials'

function buildGlobalVariable(headers: string): IGlobalVariable {
  return {
    auth: {
      set: vi.fn(),
      data: { label: 'My API', headers },
    },
  } as unknown as IGlobalVariable
}

describe('verifyCredentials', () => {
  it('saves ordinary headers', async () => {
    const $ = buildGlobalVariable('Authorization=Bearer abc\nX-Api-Key=a=b')

    await verifyCredentials($)

    expect($.auth.set).toHaveBeenCalledWith({
      headers: { Authorization: 'Bearer abc', 'X-Api-Key': 'a=b' },
      screenName: 'My API',
    })
  })

  it('rejects framing headers', async () => {
    const $ = buildGlobalVariable(
      'Authorization=Bearer abc\nTransfer-Encoding=chunked\nhost=evil.example.com',
    )

    await expect(verifyCredentials($)).rejects.toThrow(
      'These headers are not allowed: "Transfer-Encoding", "host".',
    )
    expect($.auth.set).not.toHaveBeenCalled()
  })

  it('rejects header names that axios would parse as raw header lines', async () => {
    const $ = buildGlobalVariable('Authorization: Bearer sk-live-secret=x')

    const error = await verifyCredentials($).catch((e: unknown) => e)

    expect((error as Error).message).toContain(
      'Some header names contain spaces, colons or other symbols.',
    )
    expect((error as Error).message).not.toContain('sk-live-secret')
    expect($.auth.set).not.toHaveBeenCalled()
  })
})
