import type { IExecutionStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import getDataOutMetadata from '../../triggers/get-data-out-metadata'

describe('Test getDataOutMetadata', () => {
  it('pretty_date to convert to Date', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        pretty_date: {},
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.pretty_date.label).toStrictEqual('Date')
  })

  it('pretty_time to convert to Time', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        pretty_time: {},
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.pretty_time.label).toStrictEqual('Time')
  })

  it('ISO_date_time to convert to date and time', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        ISO_date_time: {},
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.ISO_date_time.label).toStrictEqual(
      'Standard date and time',
    )
  })

  it('pretty_day_of_week to convert to day of the week', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        pretty_day_of_week: {},
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.pretty_day_of_week.label).toStrictEqual(
      'Day of the week',
    )
  })

  it('default keys to remain untouched', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        someDefaultKey: {},
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.someDefaultKey.label).toStrictEqual('someDefaultKey')
  })
})
