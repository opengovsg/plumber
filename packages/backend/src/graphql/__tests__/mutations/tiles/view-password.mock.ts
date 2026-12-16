import { randomUUID } from 'node:crypto'

import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import type { Request } from 'express'

import { hashTilePassword } from '@/helpers/auth-tiles'
import type TableMetadata from '@/models/table-metadata'
import { makeGraphqlContext } from '@/test/make-graphql-context'
import type Context from '@/types/express/context'

export const VIEW_PASSWORD = 'correct-horse-battery'

/** `getClientIp` reads the client IP from `req.headers`, which drives the per-IP lockout. */
export const generateViewOnlyContext = ({
  viewOnlyKey,
  clientIp,
}: {
  viewOnlyKey: string
  clientIp: string
}): Context =>
  makeGraphqlContext({
    req: fromPartial<Request>({
      headers: { 'x-forwarded-for': clientIp },
      socket: {},
    }),
    // IMPORTANT: anonymous viewers call this mutation, but codegen types every resolver with the authenticated Context.
    currentUser: fromAny(null),
    tilesViewKey: viewOnlyKey,
  })

export const enableViewPassword = async (
  table: TableMetadata,
  password: string = VIEW_PASSWORD,
): Promise<string> => {
  const viewOnlyKey = randomUUID()
  await table.$query().patch({
    viewOnlyKey,
    viewOnlyPassword: {
      hash: await hashTilePassword(password, viewOnlyKey),
      tokenNonce: randomUUID(),
    },
  })

  return viewOnlyKey
}
