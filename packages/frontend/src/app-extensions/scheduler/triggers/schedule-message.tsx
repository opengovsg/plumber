import type { IJSONObject } from '@plumber/types'
import { DateTime } from 'luxon'
import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

// February has no later date outside a leap year.
const LAST_DAY_IN_EVERY_MONTH = 28

const ORDINAL_SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = {
  one: 'st',
  two: 'nd',
  few: 'rd',
}

const ordinalRules = new Intl.PluralRules('en-US', { type: 'ordinal' })

const toOrdinal = (day: number): string =>
  `${day}${ORDINAL_SUFFIXES[ordinalRules.select(day)] ?? 'th'}`

const toHourLabel = (hour: number): string =>
  `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`

const hourSchema = z.coerce.number().int().min(0).max(23).transform(toHourLabel)

// The backend checks only whether the flag is truthy, so the string "false"
// includes weekends too.
const weekendSchema = z.union([z.boolean(), z.string()]).nullish()

const SCHEDULE_SCHEMAS: Record<string, z.ZodType<string>> = {
  everyHour: z
    .object({ triggersOnWeekend: weekendSchema })
    .transform(({ triggersOnWeekend }) =>
      triggersOnWeekend ? 'every hour' : 'every hour on weekdays',
    ),
  everyDay: z
    .object({ triggersOnWeekend: weekendSchema, hour: hourSchema })
    .transform(
      ({ triggersOnWeekend, hour }) =>
        `every ${triggersOnWeekend ? 'day' : 'weekday'} at ${hour}`,
    ),
  everyWeek: z
    .object({
      weekday: z.coerce.number().int().min(0).max(6),
      hour: hourSchema,
    })
    .transform(({ weekday, hour }) => `every ${WEEKDAYS[weekday]} at ${hour}`),
  everyMonth: z
    .object({ day: z.coerce.number().int().min(1).max(31), hour: hourSchema })
    .transform(({ day, hour }) => {
      const schedule = `on the ${toOrdinal(day)} of every month at ${hour}`

      return day > LAST_DAY_IN_EVERY_MONTH
        ? `${schedule}, and skips months without that date`
        : schedule
    }),
}

const dataOutSchema = z.object({ ISO_date_time: z.string() })

const getSchedule = (
  key: string | undefined,
  dataIn: IJSONObject | undefined,
): string | undefined =>
  key ? SCHEDULE_SCHEMAS[key]?.safeParse(dataIn).data : undefined

const ScheduleMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const schedule = getSchedule(step.key, executionStep.dataIn)

  const runDate = DateTime.fromISO(
    dataOutSchema.safeParse(executionStep.dataOut).data?.ISO_date_time ?? '',
  )

  if (!schedule || !runDate.isValid) {
    return null
  }

  return (
    <GuidingMessage>
      This pipe runs {schedule}. The values below are for the scheduled run on{' '}
      {runDate.toFormat('dd MMM yyyy, HH:mm', { locale: 'en-US' })}. You can use
      these values in later steps.
    </GuidingMessage>
  )
}

export default ScheduleMessage
