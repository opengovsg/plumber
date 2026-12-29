import type { FrontEndAppExtension } from '@/app-extensions/types'

import MessageSentMessage from './actions/message-sent-message'

const extensions = {
  'telegram-bot-sendMessage': {
    CheckStepMessage: MessageSentMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
