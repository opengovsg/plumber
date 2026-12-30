import { CronExpressionParser } from 'cron-parser'
import { DateTime } from 'luxon'

export default function getNextCronDateTime(cronString: string) {
  const cronDate = CronExpressionParser.parse(cronString)
  const matchingNextCronDateTime = cronDate.next()

  const matchingNextDateTime = DateTime.fromJSDate(
    matchingNextCronDateTime.toDate(),
  )

  return matchingNextDateTime
}
