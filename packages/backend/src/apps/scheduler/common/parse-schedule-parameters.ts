import { z } from 'zod'

import { BadUserInputError } from '@/errors/graphql-errors'

const wholeNumberBetween = (min: number, max: number) =>
  z
    .union([
      z.number(),
      z
        .string()
        .regex(/^\d{1,2}$/)
        .transform(Number),
    ])
    .pipe(z.number().int().min(min).max(max))

const hourSchema = wholeNumberBetween(0, 23)
const weekdaySchema = wholeNumberBetween(0, 6)
const dayOfMonthSchema = wholeNumberBetween(1, 31)

export const dailyScheduleSchema = z.object({ hour: hourSchema })

export const weeklyScheduleSchema = z.object({
  weekday: weekdaySchema,
  hour: hourSchema,
})

export const monthlyScheduleSchema = z.object({
  day: dayOfMonthSchema,
  hour: hourSchema,
})

export const parseScheduleParameters = <Schema extends z.ZodType>(
  schema: Schema,
  parameters: unknown,
): z.output<Schema> => {
  const result = schema.safeParse(parameters)

  if (result.success === false) {
    throw new BadUserInputError('Choose a valid time for this schedule.')
  }

  return result.data
}
