import type { UnauthenticatedContext } from '@/types/express/context'
import type Context from '@/types/express/context'

export type AuthenticatedGraphQLContext = Context

export type UnauthenticatedGraphQLContext = UnauthenticatedContext
