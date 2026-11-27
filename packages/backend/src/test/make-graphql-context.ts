import { fromPartial } from '@total-typescript/shoehorn'
import type { Request, Response } from 'express'

import type User from '@/models/user'
import type Context from '@/types/express/context'

// Resolver tests call resolvers directly, so there is no Express request for `setCurrentUserContext` to read.
export const makeGraphqlContext = (fields: Partial<Context> = {}): Context => ({
  req: fromPartial<Request>({ headers: {} }),
  res: fromPartial<Response>({}),
  currentUser: fromPartial<User>({}),
  isAdminOperation: false,
  ...fields,
})
