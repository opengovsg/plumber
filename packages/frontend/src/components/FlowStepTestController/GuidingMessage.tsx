import { Box, Text } from '@chakra-ui/react'
import type { ReactNode } from 'react'

/** Keeps a long name from hiding the rest of the message. */
export const MAX_VALUE_LENGTH = 60

interface GuidingMessageProps {
  /** For steps that decide what runs next. */
  outcome?: { label: string; isPositive: boolean }
  children: ReactNode
}

const GuidingMessage = ({
  outcome,
  children,
}: GuidingMessageProps): JSX.Element => (
  <Box data-test="check-step-message">
    {outcome && (
      <Text
        display="inline-block"
        px={2.5}
        py={1}
        mb={2}
        borderRadius="full"
        textStyle="subhead-2"
        bg={
          outcome.isPositive
            ? 'interaction.success-subtle.default'
            : 'secondary.100'
        }
        color={
          outcome.isPositive ? 'interaction.success.default' : 'secondary.600'
        }
      >
        {outcome.label}
      </Text>
    )}
    <Text
      textStyle="body-2"
      lineHeight="1.375rem"
      color="base.content.default"
      overflowWrap="anywhere"
    >
      {children}
    </Text>
  </Box>
)

/** A value taken from the user's own setup, set apart from the fixed copy. */
export const MessageValue = ({
  children,
}: {
  children: ReactNode
}): JSX.Element => (
  <Text as="span" fontWeight="500" color="base.content.strong">
    {children}
  </Text>
)

export default GuidingMessage
