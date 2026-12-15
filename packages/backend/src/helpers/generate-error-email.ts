import { DateTime } from 'luxon'

import appConfig from '@/config/app'
import { createRedisClient, REDIS_DB_INDEX } from '@/config/redis'
import { sendEmail } from '@/helpers/send-email'
import type Flow from '@/models/flow'

import { getNotificationCcRecipients } from './get-notification-cc-recipients'
import { safeHtml } from './html-utils'

const MAX_LENGTH = 80
export const redisClient = createRedisClient(REDIS_DB_INDEX.PIPE_ERRORS)

export const truncateFlowName = (flowName: string) =>
  flowName.length > MAX_LENGTH
    ? `${flowName.slice(0, MAX_LENGTH)}...`
    : flowName

export const createBodyErrorMessage = (
  flowName: string,
  pipeId: string,
): string => {
  const currDateTime = DateTime.now().toPlumberFormat('MMM dd yyyy, hh:mm a')
  const searchParams = new URLSearchParams()
  searchParams.set('status', 'failure')

  const appPrefixUrl = appConfig.isDev ? appConfig.webAppUrl : appConfig.baseUrl
  const redirectUrl = `/execution-pipe/${pipeId}?${searchParams.toString()}`
  const formattedUrl = `${appPrefixUrl}${redirectUrl}`

  const bodyMessage = safeHtml`
    Dear fellow plumber,
    <br>
    <br>
    We have detected that your pipe: <strong>${flowName}</strong>, has encountered an error on ${currDateTime}.
    <br>
    <br>
    This could be because of the following:
    <ol>
      <li>One of the apps you are using may be down.</li>
      <li>Some parts of the pipe you have set up may not be working as intended.</li>
    </ol>
    <p>What should you do?</p>
    <ol>
      <li>Retry the failed execution by heading to the executions tab, and clicking the <strong>Retry</strong> button on the failed execution using this link: ${formattedUrl}</li>
      <li>Check our status page at https://status.plumber.gov.sg/ to see if Plumber or any of the apps you are using are down.</li>
      <li>Correct the configuration for your broken pipe.</li>
    </ol>
    <br>
    If you are still having issues with your pipe, reply to this email and we'd be happy to help you get your pipe running again!
    <br>
    <br>
    Regards,
    <br>
    Plumber Team
  `

  return bodyMessage
}

export const isErrorEmailAlreadySent = async (
  flowId: string,
): Promise<boolean> => {
  const errorKey = `error-alert:${flowId}`

  return !!(await redisClient.exists(errorKey))
}

export const sendErrorEmail = async (flow: Flow) => {
  const truncatedFlowName = truncateFlowName(flow.name)
  const flowId = flow.id
  const userEmail = flow.user.email
  const errorKey = `error-alert:${flowId}`
  const currDatetime = DateTime.now()

  // COLLABORATORS: retrieve list of collaborators to CC if any
  const ccList = await getNotificationCcRecipients(flowId, flow)

  const errorDetails = {
    flowId,
    flowName: flow.name,
    userEmail,
    timestamp: currDatetime.toMillis(),
  }

  await sendEmail({
    subject: `Plumber: Possible error on ${truncatedFlowName}`,
    body: createBodyErrorMessage(truncatedFlowName, flowId),
    recipient: userEmail,
    replyTo: 'support@plumber.gov.sg',
    ...(ccList.length > 0 && { cc: ccList }),
  })

  await redisClient
    .multi()
    .hset(errorKey, errorDetails)
    .pexpireat(errorKey, currDatetime.endOf('day').toMillis())
    .exec()

  return errorDetails
}
