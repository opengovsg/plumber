import { describe, expect, it } from 'vitest'

import {
  addSgtDays,
  previousSgtDay,
  sgtDaysAfter,
  sgtDaysBetween,
  sgtDayWindow,
} from '../sgt-day'

describe('Singapore days', () => {
  it('maps a day to its UTC window', () => {
    expect(sgtDayWindow('2026-11-05')).toStrictEqual({
      start: new Date('2026-11-04T16:00:00.000Z'),
      end: new Date('2026-11-05T16:00:00.000Z'),
    })
  })

  it('takes yesterday in Singapore, not in UTC', () => {
    // 01:30 on 7 Nov in Singapore is still 6 Nov in UTC.
    expect(previousSgtDay(new Date('2026-11-06T17:30:00.000Z'))).toBe(
      '2026-11-06',
    )
  })

  it('lists the days after one day through another', () => {
    expect(sgtDaysAfter('2026-10-30', '2026-11-02')).toStrictEqual([
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ])
    expect(sgtDaysAfter('2026-11-02', '2026-11-02')).toStrictEqual([])
  })

  it('moves a day forward or back across a month', () => {
    expect(addSgtDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addSgtDays('2026-11-01', -6)).toBe('2026-10-26')
  })

  it('lists every day in a range, and rejects a backwards or malformed one', () => {
    expect(sgtDaysBetween('2026-10-30', '2026-11-02')).toStrictEqual([
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ])
    expect(() => sgtDaysBetween('2026-11-05', '2026-11-04')).toThrow()
    expect(() => sgtDaysBetween('5 Nov', '2026-11-05')).toThrow()
  })
})
