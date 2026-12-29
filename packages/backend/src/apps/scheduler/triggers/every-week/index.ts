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
  parseScheduleParameters,
  weeklyScheduleSchema,
} from '../../common/parse-schedule-parameters'
import getDataOutMetadata from '../get-data-out-metadata'

const trigger: IRawTrigger = {
  name: 'Weekly',
  key: 'everyWeek',
  description: 'Pipe runs every week on a day and hour you choose',
  arguments: [
    {
      label: 'Day of the week',
      key: 'weekday',
      type: 'dropdown' as const,
      description: 'What day of the week should this workflow start?',
      required: true,
      variables: false,
      showOptionValue: false,
      options: [
        {
          label: 'Monday',
          value: 1,
        },
        {
          label: 'Tuesday',
          value: 2,
        },
        {
          label: 'Wednesday',
          value: 3,
        },
        {
          label: 'Thursday',
          value: 4,
        },
        {
          label: 'Friday',
          value: 5,
        },
        {
          label: 'Saturday',
          value: 6,
        },
        {
          label: 'Sunday',
          value: 0,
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
    const { weekday, hour } = parseScheduleParameters(
      weeklyScheduleSchema,
      parameters,
    )

    return cronTimes.everyWeekOnAndAt(weekday, hour)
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
