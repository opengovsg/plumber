import type { FrontEndAppExtension } from '@/app-extensions/types'

import IfThenMessage from './actions/if-then-message'
import OnlyContinueIfMessage from './actions/only-continue-if-message'
import RepeatMessage from './actions/repeat-message'

const extensions = {
  'toolbox-ifThen': {
    CheckStepMessage: IfThenMessage,
  },
  'toolbox-onlyContinueIf': {
    CheckStepMessage: OnlyContinueIfMessage,
  },
  'toolbox-forEach': {
    CheckStepMessage: RepeatMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
