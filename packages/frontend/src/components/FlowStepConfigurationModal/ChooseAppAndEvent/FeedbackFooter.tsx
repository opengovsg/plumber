import { Flex, Icon, Link, ModalFooter, Text } from '@chakra-ui/react'
import { BiLinkExternal } from 'react-icons/bi'

import * as URLS from '@/config/urls'

interface FeedbackFooterProps {
  // Renders in the normal flow, so it scrolls with the content above it.
  inline?: boolean
}

export default function FeedbackFooter(props: FeedbackFooterProps) {
  const { inline = false } = props
  const content = (
    <>
      <Text textStyle="caption-1">{`Can't find what you need?`}</Text>
      <Link
        href={URLS.FEEDBACK_FORM_LINK}
        isExternal
        color="interaction.links.neutral-default"
        display="flex"
        alignItems="center"
        gap={1}
      >
        <Text textStyle="caption-1">Let us know</Text>
        <Icon as={BiLinkExternal} />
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
