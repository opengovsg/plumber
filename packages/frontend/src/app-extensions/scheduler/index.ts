import type { FrontEndAppExtension } from '@/app-extensions/types'

import ScheduleMessage from './triggers/schedule-message'

const extensions = {
  'scheduler-everyHour': {
    CheckStepMessage: ScheduleMessage,
  },
  'scheduler-everyDay': {
    CheckStepMessage: ScheduleMessage,
  },
  'scheduler-everyWeek': {
    CheckStepMessage: ScheduleMessage,
  },
  'scheduler-everyMonth': {
    CheckStepMessage: ScheduleMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
