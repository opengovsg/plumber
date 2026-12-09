import { Flex } from '@chakra-ui/react'
import { useState } from 'react'

import PreviewWorkflowButton from '@/pages/AiBuilder/components/PreviewWorkflowButton'

import { FeedbackButton } from './FeedbackButton'

interface ChatMessageToolbarProps {
  traceId: string
  shouldShowPreviewButton?: boolean
}

export default function ChatMessageToolbar({
  traceId,
  shouldShowPreviewButton,
}: ChatMessageToolbarProps) {
  const [submittedFeedback, setSubmittedFeedback] = useState<
    'positive' | 'negative' | null
  >(null)

  const handleFeedbackSubmit = (type: 'positive' | 'negative') => {
    setSubmittedFeedback(type)
  }

  return (
    <>
      {shouldShowPreviewButton && <PreviewWorkflowButton />}
      <Flex gap={1} mt={2}>
        <FeedbackButton
          feedbackType="positive"
          traceId={traceId}
          onFeedbackSubmit={handleFeedbackSubmit}
          isSubmitted={submittedFeedback === 'positive'}
        />

        <FeedbackButton
          feedbackType="negative"
          traceId={traceId}
          onFeedbackSubmit={handleFeedbackSubmit}
          isSubmitted={submittedFeedback === 'negative'}
        />
      </Flex>
    </>
  )
}
