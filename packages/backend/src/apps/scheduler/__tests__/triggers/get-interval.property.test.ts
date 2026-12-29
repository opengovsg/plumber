import type { IJSONObject, IRawTrigger } from '@plumber/types'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'

import everyDay from '../../triggers/every-day'
import everyHour from '../../triggers/every-hour'
import everyMonth from '../../triggers/every-month'
import everyWeek from '../../triggers/every-week'

const getInterval = (
  trigger: IRawTrigger,
  parameters: Record<string, unknown>,
) => trigger.getInterval?.(parameters as IJSONObject)

const validValue = (min: number, max: number) =>
  fc.integer({ min, max }).chain((value) =>
    fc.record({
      value: fc.constant(value),
      saved: fc.constantFrom<number | string>(value, String(value)),
    }),
  )

const invalidValue = (min: number, max: number) => {
  const outOfRange = fc
    .integer({ min: -99, max: 99 })
    .filter((value) => value < min || value > max)

  return fc.oneof(
    outOfRange,
    outOfRange.map(String),
    fc
      .double({ min, max, noNaN: true })
      .filter((value) => !Number.isInteger(value)),
    fc.string().filter((value) => !/^\d{1,2}$/.test(value)),
    fc.constantFrom(null, undefined, Number.NaN),
    fc.boolean(),
    fc.array(fc.integer({ min, max })),
    fc.object(),
  )
}

const hour = validValue(0, 23)
const weekday = validValue(0, 6)
const day = validValue(1, 31)

const invalidHour = invalidValue(0, 23)
const invalidWeekday = invalidValue(0, 6)
const invalidDay = invalidValue(1, 31)

const triggersOnWeekend = fc.constantFrom(true, false, undefined)

const expectRejected = (
  trigger: IRawTrigger,
  parameters: Record<string, unknown>,
) => {
  expect(() => getInterval(trigger, parameters)).toThrow(BadUserInputError)
}

describe('scheduler getInterval', () => {
  it('everyHour depends only on the weekend choice', () => {
    fc.assert(
      fc.property(triggersOnWeekend, (weekend) => {
        expect(getInterval(everyHour, { triggersOnWeekend: weekend })).toBe(
          weekend ? '0 * * * *' : '0 * * * 1-5',
        )
      }),
    )
  })

  it('everyDay uses every valid hour', () => {
    fc.assert(
      fc.property(hour, triggersOnWeekend, (h, weekend) => {
        expect(
          getInterval(everyDay, { hour: h.saved, triggersOnWeekend: weekend }),
        ).toBe(weekend ? `0 ${h.value} * * *` : `0 ${h.value} * * 1-5`)
      }),
    )
  })

  it('everyWeek uses every valid weekday and hour', () => {
    fc.assert(
      fc.property(weekday, hour, (w, h) => {
        expect(
          getInterval(everyWeek, { weekday: w.saved, hour: h.saved }),
        ).toBe(`0 ${h.value} * * ${w.value}`)
      }),
    )
  })

  it('everyMonth uses every valid day and hour', () => {
    fc.assert(
      fc.property(day, hour, (d, h) => {
        expect(getInterval(everyMonth, { day: d.saved, hour: h.saved })).toBe(
          `0 ${h.value} ${d.value} * *`,
        )
      }),
    )
  })

  it('everyDay rejects an invalid hour', () => {
    fc.assert(
      fc.property(invalidHour, triggersOnWeekend, (h, weekend) => {
        expectRejected(everyDay, { hour: h, triggersOnWeekend: weekend })
      }),
    )
  })

  it('everyWeek rejects an invalid weekday or hour', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.record({
            weekday: invalidWeekday,
            hour: hour.map(({ saved }) => saved),
          }),
          fc.record({
            weekday: weekday.map(({ saved }) => saved),
            hour: invalidHour,
          }),
        ),
        (parameters) => expectRejected(everyWeek, parameters),
      ),
    )
  })

  it('everyMonth rejects an invalid day or hour', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.record({
            day: invalidDay,
            hour: hour.map(({ saved }) => saved),
          }),
          fc.record({
            day: day.map(({ saved }) => saved),
            hour: invalidHour,
          }),
        ),
        (parameters) => expectRejected(everyMonth, parameters),
      ),
    )
  })
})
