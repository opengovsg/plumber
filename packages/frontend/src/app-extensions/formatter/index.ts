import type { FrontEndAppExtension } from '@/app-extensions/types'

import FormatDateMessage from './actions/format-date-message'

const extensions = {
  'formatter-dateTime': {
    CheckStepMessage: FormatDateMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
