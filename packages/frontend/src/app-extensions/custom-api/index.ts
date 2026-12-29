import type { FrontEndAppExtension } from '@/app-extensions/types'

import HttpRequestMessage from './actions/http-request-message'

const extensions = {
  'custom-api-httpRequest': {
    CheckStepMessage: HttpRequestMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
