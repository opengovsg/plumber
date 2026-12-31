import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

const chatSchema = z.object({
  type: z.enum(['private', 'group', 'supergroup', 'channel']),
  title: z.string().optional(),
  first_name: z.string().optional(),
  username: z.string().optional(),
})

const dataOutSchema = z.object({
  result: z.object({ chat: chatSchema.optional().catch(undefined) }),
})

const ChatName = ({
  chat,
}: {
  chat: z.infer<typeof chatSchema> | undefined
}): JSX.Element => {
  const name = chat?.title || chat?.first_name || chat?.username

  if (!chat || !name) {
    return <>your Telegram chat</>
  }

  const value = (
    <MessageValue>
      {truncateConditionLabel(name, MAX_VALUE_LENGTH)}
    </MessageValue>
  )

  if (chat.type === 'private') {
    return <>{value} on Telegram</>
  }

  return (
    <>
      the Telegram {chat.type === 'channel' ? 'channel' : 'group'} {value}
    </>
  )
}

const MessageSentMessage = ({
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataOut.success) {
    return null
  }

  return (
    <GuidingMessage>
      Plumber sent a test message to{' '}
      <ChatName chat={dataOut.data.result.chat} />. Check the chat to see how it
      looks.
    </GuidingMessage>
  )
}

export default MessageSentMessage
