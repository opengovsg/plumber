import { Flex, Link, ModalFooter, Text } from '@chakra-ui/react'
import { usePostHog } from 'posthog-js/react'

import * as URLS from '@/config/urls'

interface FeedbackFooterProps {
  // Renders in the normal flow, so it scrolls with the content above it.
  inline?: boolean
}

export default function FeedbackFooter(props: FeedbackFooterProps) {
  const { inline = false } = props
  const posthog = usePostHog()

  const content = (
    <>
      <Text textStyle="caption-1" fontWeight="normal">
        {`Can't find what you need?`}
      </Text>
      <Link
        href={URLS.FEEDBACK_FORM_LINK}
        isExternal
        onClick={() =>
          posthog.capture('flow_editor:add_step_request_clicked', {
            from: 'footer',
          })
        }
        color="interaction.links.neutral-default"
      >
        <Text textStyle="caption-1" fontWeight="normal">
          Let us know
        </Text>
      </Link>
    </>
  )

  return inline ? (
    <Flex justifyContent="center" gap={1} pt={6}>
      {content}
    </Flex>
  ) : (
    <ModalFooter justifyContent="center" gap={1} pb={0} flexShrink={0}>
      {content}
    </ModalFooter>
  )
}
