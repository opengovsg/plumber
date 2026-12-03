import { Flex, Icon } from '@chakra-ui/react'
import { FaStop } from 'react-icons/fa'
import { LuArrowUp } from 'react-icons/lu'

interface SendButtonProps {
  onClick: (event: React.MouseEvent) => void
  isDisabled?: boolean
  isStreaming?: boolean
  onStop?: () => void
}

/**
 * Send and stop share one fixed-size slot, so the composer row never shifts
 * when a reply starts streaming or the user starts typing.
 */
export default function SendButton({
  onClick,
  isDisabled = false,
  isStreaming = false,
  onStop,
}: SendButtonProps) {
  const isStop = isStreaming && onStop !== undefined
  const isInactive = !isStop && (isDisabled || isStreaming)

  return (
    <Flex
      as="button"
      type="button"
      aria-label={isStop ? 'Stop' : 'Send'}
      align="center"
      justify="center"
      flexShrink={0}
      boxSize="36px"
      borderRadius="full"
      bg={
        isStop
          ? 'red.500'
          : isInactive
            ? 'interaction.support.disabled-content'
            : 'primary.500'
      }
      color="white"
      cursor={isInactive ? 'default' : 'pointer'}
      transition="background-color 0.15s ease"
      _hover={
        isInactive ? undefined : { bg: isStop ? 'red.600' : 'primary.600' }
      }
      disabled={isInactive}
      onClick={isStop ? onStop : onClick}
    >
      {isStop ? (
        <Icon as={FaStop} boxSize="12px" />
      ) : (
        <Icon as={LuArrowUp} boxSize="18px" strokeWidth={2.25} />
      )}
    </Flex>
  )
}
