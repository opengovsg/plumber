// Mirrors backend-analytics' helper, because packages cannot import each other's src/test.
import { S3Client } from '@aws-sdk/client-s3'
import type { ServiceInputTypes, ServiceOutputTypes } from '@aws-sdk/client-s3'

/**
 * Answers one S3 command. The command is the instance passed to `send`, so `instanceof` narrows it.
 */
export type S3Answer = (command: {
  input: ServiceInputTypes
}) => ServiceOutputTypes | Promise<ServiceOutputTypes>

/**
 * Builds a real S3 client that answers each command with `answer` instead of calling AWS.
 *
 * The answer runs before signing and endpoint resolution, so tests need no credentials or network.
 */
export const answeringS3Client = (answer: S3Answer): S3Client => {
  const client = new S3Client({
    region: 'ap-southeast-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  })

  client.middlewareStack.add(
    () => async (command: { input: ServiceInputTypes }) => ({
      output: await answer(command),
      response: {},
    }),
    { step: 'initialize', priority: 'high', name: 'answerS3CommandInTest' },
  )

  return client
}
