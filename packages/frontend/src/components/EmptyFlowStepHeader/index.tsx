import { Flex, Icon, Text } from '@chakra-ui/react'
import { Button } from '@opengovsg/design-system-react'
import { useContext } from 'react'
import { BiPlus, BiSolidBolt } from 'react-icons/bi'

import { EditorContext } from '@/contexts/Editor'
import { getFlowStepHeaderWidth } from '@/helpers/editor'
import { useIsTriggerFirstPipe } from '@/hooks/useIsTriggerFirstPipe'

import { pulsingBoxStyles, triggerFirstPulsingBoxStyles } from './styles'

interface EmptyFlowStepHeaderProps {
  isTrigger: boolean
  onModalOpen: () => void
  isNested?: boolean
}

export default function EmptyFlowStepHeader(
  props: EmptyFlowStepHeaderProps,
): JSX.Element {
  const { isTrigger, onModalOpen, isNested } = props

  const { isDrawerOpen, isMobile, isEmptyPipe, readOnly } =
    useContext(EditorContext)

  const isTriggerFirstPipe = useIsTriggerFirstPipe()

  return (
    <Flex
      data-test="flow-step"
      borderWidth="1px"
      borderColor="base.divider.medium"
      borderRadius="lg"
      bg="white"
      p={4}
      h={isNested ? '48px' : '64px'}
      alignItems="center"
      gap={4}
      onClick={() => !readOnly && onModalOpen()}
      _hover={{
        bg: 'interaction.muted.neutral.hover',
        cursor: readOnly ? 'not-allowed' : 'pointer',
      }}
      _active={{
        bg: 'interaction.muted.neutral.active',
      }}
      w={getFlowStepHeaderWidth(isDrawerOpen, isMobile, isNested)}
      sx={
        isEmptyPipe && isTrigger && !readOnly
          ? isTriggerFirstPipe
            ? triggerFirstPulsingBoxStyles
            : pulsingBoxStyles
          : {}
      }
    >
      <Icon
        as={isTrigger ? BiSolidBolt : BiPlus}
        boxSize={6}
        color="interaction.sub.default"
      />
      <Text textStyle="subhead-1" noOfLines={1} flex={1} minW={0}>
        {isTrigger
          ? isTriggerFirstPipe
            ? 'Choose how your workflow starts'
            : 'Choose how you want your workflow to start'
          : 'Add step'}
      </Text>
      {isTriggerFirstPipe && isTrigger && !readOnly && (
        <Button
          size="xs"
          borderRadius="full"
          px={4}
          flexShrink={0}
          aria-label="Add trigger"
          bg="secondary.100"
          borderColor="secondary.100"
          color="secondary.700"
          _hover={{ bg: 'secondary.200', borderColor: 'secondary.200' }}
          _active={{ bg: 'secondary.300', borderColor: 'secondary.300' }}
          onClick={(e) => {
            // The card is also clickable, so stop it opening the modal twice.
            e.stopPropagation()
            onModalOpen()
          }}
        >
          Add
        </Button>
      )}
    </Flex>
  )
}
