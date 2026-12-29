import type { IGlobalVariable, IRawTrigger } from '@plumber/types'
import { DateTime } from 'luxon'

import StepError from '@/errors/step'

import {
  TIME_OF_DAY_DESCRIPTION,
  TIME_OF_DAY_OPTIONS,
} from '../../common/constants'
import cronTimes from '../../common/cron-times'
import getDateTimeObjectRepresentation from '../../common/get-date-time-object'
import getNextCronDateTime from '../../common/get-next-cron-date-time'
import {
  dailyScheduleSchema,
  parseScheduleParameters,
} from '../../common/parse-schedule-parameters'
import getDataOutMetadata from '../get-data-out-metadata'

const trigger: IRawTrigger = {
  name: 'Daily',
  key: 'everyDay',
  description: 'Pipe runs every day at an hour you choose',
  arguments: [
    {
      label: 'Trigger on weekends?',
      key: 'triggersOnWeekend',
      type: 'boolean-radio' as const,
      description: 'Should this workflow start on Saturday and Sunday?',
      required: true,
      value: false,
      // flip the order of the default options
      options: [
        {
          label: 'Yes',
          value: true,
        },
        {
          label: 'No',
          value: false,
        },
      ],
    },
    {
      label: 'Time of day',
      key: 'hour',
      type: 'dropdown' as const,
      description: TIME_OF_DAY_DESCRIPTION,
      required: true,
      variables: false,
      showOptionValue: false,
      options: TIME_OF_DAY_OPTIONS,
    },
  ],
  getDataOutMetadata,

  getInterval(parameters: IGlobalVariable['step']['parameters']) {
    const { hour } = parseScheduleParameters(dailyScheduleSchema, parameters)

    if (parameters.triggersOnWeekend as boolean) {
      return cronTimes.everyDayAt(hour)
    }

    return cronTimes.everyDayExcludingWeekendsAt(hour)
  },

  async run($) {
    if (!this.getInterval) {
      throw new StepError({
        name: 'Trigger is missing getInterval',
        solution:
          'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
        kind: 'internal',
      })
    }

    const nextCronDateTime = getNextCronDateTime(
      this.getInterval($.step.parameters),
    )

    const dateTime = DateTime.now()

    const dateTimeObjectRepresentation = getDateTimeObjectRepresentation(
      $.execution.testRun ? nextCronDateTime : dateTime,
    )

    const dataItem = {
      raw: dateTimeObjectRepresentation,
      meta: {
        internalId: dateTime.toMillis().toString(),
      },
    }

    await $.pushTriggerItem(dataItem)
  },
}

export default trigger
