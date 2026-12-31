/**
 * Business-critical rules for Scheduler:
 * 1. "Scheduler output keys and formats never change. Users reference any of
 *    them as variables."
 *    - year, month, day, hour, minute, second, millisecond (Luxon toObject)
 *    - ISO_date_time (ISO 8601 with +08:00)
 *    - pretty_date (dd MMM yyyy)
 *    - pretty_time (Luxon TIME_WITH_SECONDS, en-SG)
 *    - pretty_day_of_week (cccc)
 *    - day_of_week (1 Monday to 7 Sunday)
 * 2. "Scheduler times are Singapore time."
 * 3. "Publishing stores the repeatable job under the key `flow-<flowId>`.
 *    Unpublishing removes the schedule entry, the `repeat:<key>` hash and the
 *    delayed next-run job. This holds for both the `flow-<flowId>` key and the
 *    legacy `flow-<id>:<id>:::<cron>` key written by bullmq 5.7.8."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * This file pins rule 3's delayed job ids. Its Redis tests live in
 * `business-rules.critical.itest.ts`.
 *
 * The reconciler's missed-run computation in Asia/Singapore is pinned by
 * `services/reconciler/checks/scheduler-pipes/__tests__/missed-runs.critical.test.ts`.
 */
// Avoid cyclic imports when loading the scheduler triggers
import '@/apps'
import '@/config/datetime'
import type { IGlobalVariable, IRawTrigger } from '@plumber/types'
import fc from 'fast-check'
import { DateTime } from 'luxon'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import everyDay from '@/apps/scheduler/triggers/every-day'
import everyHour from '@/apps/scheduler/triggers/every-hour'
import everyMonth from '@/apps/scheduler/triggers/every-month'
import everyWeek from '@/apps/scheduler/triggers/every-week'
import { getRepeatDelayedJobIds } from '@/helpers/repeatable-jobs'

import getDateTimeObjectRepresentation from '../common/get-date-time-object'

const SGT_OFFSET_HOURS = 8
const HOUR_MILLIS = 3_600_000

// Singapore used +07:30 before 1982.
const instantMillis = fc.integer({
  min: Date.UTC(1982, 0, 1),
  max: Date.UTC(2100, 0, 1),
})

// Rule 1
describe('Test get date time object format', () => {
  describe('Test pretty_date', () => {
    it('Single digit date should be double padded', () => {
      const dateTime = DateTime.local(2023, 11, 1)
      expect(
        getDateTimeObjectRepresentation(dateTime).pretty_date,
      ).toStrictEqual('01 Nov 2023')
    })

    it('Double digit date should not require extra padding', () => {
      const dateTime = DateTime.local(2023, 10, 21)
      expect(
        getDateTimeObjectRepresentation(dateTime).pretty_date,
      ).toStrictEqual('21 Oct 2023')
    })
  })

  it('dd MMM yyyy format should be corrected to en-US', () => {
    const dateTime = DateTime.local(2025, 9, 1)
    expect(getDateTimeObjectRepresentation(dateTime).pretty_date).toStrictEqual(
      '01 Sep 2025',
    )
  })
})

// Rule 1
describe('scheduler output keys and formats', () => {
  it('outputs exactly the pinned keys and formats on a Sunday', () => {
    // 2026-12-27 is a Sunday.
    const dateTime = DateTime.fromMillis(Date.UTC(2026, 11, 27, 1, 5, 7, 123))

    expect(getDateTimeObjectRepresentation(dateTime)).toStrictEqual({
      year: 2026,
      month: 12,
      day: 27,
      hour: 9,
      minute: 5,
      second: 7,
      millisecond: 123,
      ISO_date_time: '2026-12-27T09:05:07.123+08:00',
      pretty_date: '27 Dec 2026',
      pretty_time: '9:05:07 am',
      pretty_day_of_week: 'Sunday',
      day_of_week: 7,
    })
  })

  it('numbers the days of the week from 1 Monday to 7 Sunday', () => {
    // 2026-12-21 is a Monday.
    const days = Array.from({ length: 7 }, (_, index) =>
      getDateTimeObjectRepresentation(DateTime.local(2026, 12, 21 + index)),
    )

    expect(
      days.map(({ day_of_week, pretty_day_of_week }) => [
        day_of_week,
        pretty_day_of_week,
      ]),
    ).toStrictEqual([
      [1, 'Monday'],
      [2, 'Tuesday'],
      [3, 'Wednesday'],
      [4, 'Thursday'],
      [5, 'Friday'],
      [6, 'Saturday'],
      [7, 'Sunday'],
    ])
  })
})

// Rule 2
describe('scheduler times are Singapore time', () => {
  it('sets Luxon defaults to Singapore', () => {
    const now = DateTime.now()

    expect(now.zoneName).toStrictEqual('Asia/Singapore')
    expect(now.locale).toStrictEqual('en-SG')
  })

  it('outputs any instant in +08:00', () => {
    fc.assert(
      fc.property(instantMillis, (millis) => {
        const output = getDateTimeObjectRepresentation(
          DateTime.fromJSDate(new Date(millis)),
        )

        const sgtWallClock = new Date(millis + SGT_OFFSET_HOURS * HOUR_MILLIS)

        expect(String(output.ISO_date_time).endsWith('+08:00')).toBe(true)
        expect([
          output.year,
          output.month,
          output.day,
          output.hour,
        ]).toStrictEqual([
          sgtWallClock.getUTCFullYear(),
          sgtWallClock.getUTCMonth() + 1,
          sgtWallClock.getUTCDate(),
          sgtWallClock.getUTCHours(),
        ])
      }),
    )
  })
})

// Rules 1 and 2
describe('live scheduler trigger output', () => {
  // Saturday 16:30:05 UTC is Sunday 00:30:05 in Singapore.
  const NOW_MILLIS = Date.UTC(2024, 2, 9, 16, 30, 5)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW_MILLIS)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each<IRawTrigger>([everyHour, everyDay, everyWeek, everyMonth])(
    'pushes the Singapore date and time from $key',
    async (trigger) => {
      assert(trigger.run)

      const pushTriggerItem = vi.fn<IGlobalVariable['pushTriggerItem']>()

      const $ = {
        step: {
          parameters: { triggersOnWeekend: true, hour: 0, weekday: 0, day: 10 },
        },
        execution: { testRun: false },
        pushTriggerItem,
      } as unknown as IGlobalVariable

      await trigger.run($)

      expect(pushTriggerItem.mock.calls).toStrictEqual([
        [
          {
            raw: {
              year: 2024,
              month: 3,
              day: 10,
              hour: 0,
              minute: 30,
              second: 5,
              millisecond: 0,
              ISO_date_time: '2024-03-10T00:30:05.000+08:00',
              pretty_date: '10 Mar 2024',
              pretty_time: '12:30:05 am',
              pretty_day_of_week: 'Sunday',
              day_of_week: 7,
            },
            meta: { internalId: String(NOW_MILLIS) },
          },
        ],
      ])
    },
  )
})

const FLOW_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const NAME = `flow-${FLOW_ID}`

// Rule 3
describe(getRepeatDelayedJobIds, () => {
  // Expected ids below were read out of a real Redis `delayed` zset after
  // publishing under each bullmq version.
  it('covers both legacy-concat recipes', () => {
    const ids = getRepeatDelayedJobIds({
      name: NAME,
      key: `${NAME}:${FLOW_ID}:::* * * * *`,
      next: 1_787_239_320_000,
      jobId: FLOW_ID,
    })

    expect(ids).toContain(
      'repeat:271717317a1e6e4d2611b6543790feba:1787239320000',
    )
    expect(ids).toContain(`repeat:${NAME}:1787239320000`)
  })

  it('covers the 5.7.8 recipe, which hashes the job id in', () => {
    const ids = getRepeatDelayedJobIds({
      name: NAME,
      key: `${NAME}:${FLOW_ID}:::*/15 * * * *`,
      next: 1_787_239_800_000,
      jobId: FLOW_ID,
    })

    expect(ids).toContain(
      'repeat:d851c305ee9693b3d5e2df1e113301f3:1787239800000',
    )
  })

  it('uses the member verbatim when it is our custom key', () => {
    expect(
      getRepeatDelayedJobIds({
        name: NAME,
        key: NAME,
        next: 1_787_239_320_000,
        jobId: FLOW_ID,
      }),
    ).toStrictEqual([`repeat:${NAME}:1787239320000`])
  })

  it('uses the member verbatim when 5.70.2 hashed it', () => {
    const hashedMember = '5a4f970488ab3c763935feefe3eea118'

    const ids = getRepeatDelayedJobIds({
      name: NAME,
      key: hashedMember,
      next: 1_787_239_320_000,
      jobId: FLOW_ID,
    })

    expect(ids).toContain(`repeat:${hashedMember}:1787239320000`)
  })
})
