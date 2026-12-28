// @vitest-environment jsdom
import type { IExecutionStep, IJSONObject, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { Settings } from 'luxon'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

import { getExtension } from '@/app-extensions'

const RUN_DATE = '2026-12-17T09:00:00.000+08:00'

beforeAll(() => {
  Settings.defaultZone = 'Asia/Singapore'
})

const renderMessage = (
  key: string,
  dataIn: IJSONObject,
  dataOut: IJSONObject = { ISO_date_time: RUN_DATE },
): string => {
  const Message = getExtension('scheduler', key)?.CheckStepMessage

  if (!Message) {
    throw new Error(`No message for ${key}`)
  }

  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <Message
      step={fromPartial<IStep>({ appKey: 'scheduler', key })}
      executionStep={fromPartial<IExecutionStep>({ dataIn, dataOut })}
    />,
  )

  for (const style of container.querySelectorAll('style')) {
    style.remove()
  }

  return container.textContent ?? ''
}

describe('Scheduler message', () => {
  it.each<[string, IJSONObject, string]>([
    ['everyHour', { triggersOnWeekend: true }, 'every hour'],
    ['everyHour', { triggersOnWeekend: false }, 'every hour on weekdays'],
    ['everyDay', { triggersOnWeekend: true, hour: 0 }, 'every day at 12am'],
    ['everyDay', { triggersOnWeekend: false, hour: 9 }, 'every weekday at 9am'],
    ['everyHour', { triggersOnWeekend: 'false' }, 'every hour'],
    ['everyDay', { triggersOnWeekend: 'true', hour: '9' }, 'every day at 9am'],
    ['everyWeek', { weekday: 0, hour: 12 }, 'every Sunday at 12pm'],
    ['everyWeek', { weekday: 6, hour: 23 }, 'every Saturday at 11pm'],
    ['everyMonth', { day: 1, hour: 13 }, 'on the 1st of every month at 1pm'],
    ['everyMonth', { day: 12, hour: 9 }, 'on the 12th of every month at 9am'],
    ['everyMonth', { day: 22, hour: 9 }, 'on the 22nd of every month at 9am'],
    ['everyMonth', { day: 23, hour: 9 }, 'on the 23rd of every month at 9am'],
    [
      'everyMonth',
      { day: 31, hour: 9 },
      'on the 31st of every month at 9am, and skips months without that date',
    ],
  ])('describes %s with %j', (key, dataIn, schedule) => {
    expect(renderMessage(key, dataIn)).toBe(
      `This pipe runs ${schedule}. The values below are for the scheduled run on 17 Dec 2026, 09:00. You can use these values in later steps.`,
    )
  })

  it.each<[string, IJSONObject, IJSONObject]>([
    ['the hour is missing', {}, { ISO_date_time: RUN_DATE }],
    ['the run date is missing', { hour: 9 }, {}],
    ['the run date is malformed', { hour: 9 }, { ISO_date_time: 'soon' }],
  ])('shows nothing when %s', (_, dataIn, dataOut) => {
    expect(renderMessage('everyDay', dataIn, dataOut)).toBe('')
  })
})
