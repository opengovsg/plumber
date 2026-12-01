import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import requestOtp from '@/graphql/mutations/request-otp'
import * as scrypt from '@/helpers/scrypt'
import User from '@/models/user'
import Context from '@/types/express/context'

const CONCURRENT_REQUESTS = 2

describe('requestOtp', () => {
  let email: string

  beforeEach(async () => {
    email = `request-otp-${Date.now()}@open.gov.sg`
    await User.query().insert({ email })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function request() {
    return requestOtp({}, { input: { email } }, {} as Context)
  }

  it('lets only one of two racing requests save an OTP', async () => {
    // Holds every request at the hash until all have passed the early
    // cooldown check, so only the conditional update can stop the race.
    const hashWithScrypt = scrypt.hashWithScrypt
    let release = () => {}
    const allArrived = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = 0
    vi.spyOn(scrypt, 'hashWithScrypt').mockImplementation(async (...args) => {
      arrived++
      if (arrived === CONCURRENT_REQUESTS) {
        release()
      }
      await allArrived
      return hashWithScrypt(...args)
    })

    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENT_REQUESTS }, request),
    )

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const r of results.filter((r) => r.status === 'rejected')) {
      expect((r as PromiseRejectedResult).reason.message).toMatch(
        /^Please wait/,
      )
    }
  })

  it('sends a new OTP once the cooldown has passed', async () => {
    await expect(request()).resolves.toBe(true)
    await User.query()
      .patch({ otpSentAt: new Date(Date.now() - 31 * 1000) })
      .where({ email })

    await expect(request()).resolves.toBe(true)
  })
})
