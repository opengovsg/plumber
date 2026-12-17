import type User from '@/models/user'

import type { QueryResolvers } from '../__generated__/types.generated'

const getCurrentUser: NonNullable<QueryResolvers['getCurrentUser']> = (
  _parent,
  _params,
  context,
): User | null => context.currentUser

export default getCurrentUser
