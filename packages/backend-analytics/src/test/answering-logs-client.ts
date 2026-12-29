import { CloudWatchLogsClient } from '@aws-sdk/client-cloudwatch-logs'
import type {
  ServiceInputTypes,
  ServiceOutputTypes,
} from '@aws-sdk/client-cloudwatch-logs'

/**
 * Answers one CloudWatch Logs command. The command is the instance passed to `send`, so `instanceof` narrows it.
 */
export type LogsAnswer = (command: {
  input: ServiceInputTypes
}) => ServiceOutputTypes | Promise<ServiceOutputTypes>

/**
 * Builds a real CloudWatch Logs client that answers each command with `answer` instead of calling AWS.
 *
 * The answer runs before signing and endpoint resolution, so tests need no credentials or network.
 */
export const answeringLogsClient = (
  answer: LogsAnswer,
): CloudWatchLogsClient => {
  const client = new CloudWatchLogsClient({
    region: 'ap-southeast-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  })

  client.middlewareStack.add(
    () => async (command: { input: ServiceInputTypes }) => ({
      output: await answer(command),
      response: {},
    }),
    { step: 'initialize', priority: 'high', name: 'answerLogsCommandInTest' },
  )

  return client
}
