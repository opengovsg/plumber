import type { FrontEndAppExtension } from '@/app-extensions/types'

import CheckStepButton from './triggers/check-step-button'
import SubmissionMessage from './triggers/submission-message'

const extensions = {
  'formsg-newSubmission': {
    CheckStepButton,
    CheckStepMessage: SubmissionMessage,
  },
  'formsg-mrfSubmission': {
    CheckStepButton,
    CheckStepMessage: SubmissionMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
