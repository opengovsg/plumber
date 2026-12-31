import type { FrontEndAppExtension } from '@/app-extensions/types'

import CheckStepButton from './actions/send-transactional-email/check-step-button'
import EmailSentMessage from './actions/send-transactional-email/email-sent-message'

const extensions = {
  'postman-sendTransactionalEmail': {
    CheckStepButton,
    CheckStepMessage: EmailSentMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
