import type { NextFunction, Request } from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'

import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import { spyOnLogger } from '@/test/spy-on-logger'

import router from '../admin'

const mocks = vi.hoisted(() => ({
  whitelistEmails: vi.fn<(emails: string[]) => Promise<string[]>>(),
}))

vi.mock('@/models/email-suppression-entry', () => ({
  default: { whitelistEmails: mocks.whitelistEmails },
}))

const noopNext: NextFunction = () => undefined

const executeWhitelistHandler = (req: Request) => {
  const handler = router.stack.find(
    (layer) => layer.route?.path === '/email-suppression/whitelist',
  )?.route?.stack[0]?.handle

  if (!handler) {
    throw new Error('whitelist handler not found in admin router')
  }

  const res = buildExpressResponse()

  return handler(req, res, noopNext)
}

describe('POST /api/admin/email-suppression/whitelist', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('logs the admin separately from the target user', async () => {
    mocks.whitelistEmails.mockResolvedValueOnce(['a@x.com'])
    const logger = spyOnLogger()
    const req = buildExpressResponse().req
    req.body = { emails: ['a@x.com'] }
    req.context = {
      req,
      res: req.res!,
      currentUser: User.fromJson(
        { id: 'target-id', email: 'target@agency.gov.sg' },
        { skipValidation: true },
      ),
      isAdminOperation: true,
      adminEmail: 'admin@open.gov.sg',
    }

    await executeWhitelistHandler(req)

    expect(logger.info).toHaveBeenCalledWith(
      'Admin whitelisted emails from suppression list',
      expect.objectContaining({
        adminEmail: 'admin@open.gov.sg',
        targetUserEmail: 'target@agency.gov.sg',
      }),
    )
  })
})
