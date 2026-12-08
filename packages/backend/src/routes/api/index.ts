import { Router } from 'express'

import adminRouter from './admin'
import appsRouter from './apps'
import chatRouter from './chat'
import connectionsRouter from './connections'
import dynamicDataRouter from './dynamic-data'
import {
  blockAdminOperations,
  requireAuthentication,
  setCurrentUserContext,
} from './middleware/authentication'
import templateDescriptionRouter from './template-description'
import templatesRouter from './templates'

const router: Router = Router()

// Apply authentication middleware to ALL API routes
// This mirrors how GraphQL handles authentication via context
router.use(setCurrentUserContext)

router.use(requireAuthentication)

// Mount routes that admins can access before blockAdminOperations
router.use('/apps', appsRouter)

router.use('/admin', adminRouter)

// Block admin mutations for all subsequent routes
router.use(blockAdminOperations)

router.use('/chat', chatRouter)

router.use('/connections', connectionsRouter)

router.use('/dynamic-data', dynamicDataRouter)

router.use('/templates', templatesRouter)

router.use('/template-description', templateDescriptionRouter)

// Future routes can be added here:
// router.use('/users', usersRouter)
// router.use('/analytics', analyticsRouter)
// etc.

export default router
