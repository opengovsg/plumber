import { randomUUID } from 'node:crypto'

import { hashTilePassword } from '@/helpers/auth-tiles'
import type TableMetadata from '@/models/table-metadata'
import type Context from '@/types/express/context'

export const VIEW_PASSWORD = 'correct-horse-battery'

/**
 * `getClientIp` reads `req.headers`, so the shared table mock's `req: null`
 * cannot drive the per-IP lockout.
 */
export const generateViewOnlyContext = ({
  viewOnlyKey,
  clientIp,
}: {
  viewOnlyKey: string
  clientIp: string
}): Context =>
  ({
    req: { headers: { 'x-forwarded-for': clientIp }, socket: {} },
    res: null,
    currentUser: null,
    isAdminOperation: false,
    tilesViewKey: viewOnlyKey,
  }) as unknown as Context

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
