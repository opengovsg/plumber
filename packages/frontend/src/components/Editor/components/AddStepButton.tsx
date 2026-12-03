import { Box, Divider, useDisclosure } from '@chakra-ui/react'
import { IconButton, TouchableTooltip } from '@opengovsg/design-system-react'
import { usePostHog } from 'posthog-js/react'
import { BiPlus } from 'react-icons/bi'

import EmptyFlowStepHeader from '@/components/EmptyFlowStepHeader'
import FlowStepConfigurationModal from '@/components/FlowStepConfigurationModal'
import type { EditorStep } from '@/graphql/editor-flow'
import { useIsTriggerFirstPipe } from '@/hooks/useIsTriggerFirstPipe'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'

import UnsavedChangesAlert from './UnsavedChangesAlert'

interface AddStepButtonProps {
  isHidden: boolean
  isDisabled: boolean
  isLastStep: boolean
  showEmptyAction: boolean
  step: EditorStep
}

export const AddStepButton = (props: AddStepButtonProps): JSX.Element => {
  const posthog = usePostHog()
  const { isHidden, isLastStep, step, isDisabled, showEmptyAction } = props
  const { isOpen, onOpen, onClose } = useDisclosure()
  const isTriggerFirstPipe = useIsTriggerFirstPipe()

  const {
    cancelRef,
    isWarningOpen,
    onWarningClose,
    handleProceed,
    handleLeave,
  } = useUnsavedChanges({
    onProceed: onOpen,
  })

  return (
    <Box
      pos="relative"
      display="flex"
      flexDir="column"
      alignItems="center"
      alignSelf="stretch"
      h="auto"
      w="100%"
    >
      {isHidden || (isDisabled && !isLastStep) ? (
        !isLastStep && (
          // If in between add button is disabled, we hide it
          <Divider
            h={12}
            orientation="vertical"
            borderColor="base.divider.strong"
          />
        )
      ) : (
        <>
          {/* Show empty action instead of add button */}
          {showEmptyAction && (
            <>
              {/* Top vertical line */}
              <Divider
                orientation="vertical"
                borderColor="base.divider.strong"
                h={12}
              />
              <EmptyFlowStepHeader
                isTrigger={false}
                onModalOpen={() => {
                  handleProceed()
                  posthog.capture('flow_editor:add_step_clicked', {
                    entry_point: 'empty_action',
                  })
                }}
              />
            </>
          )}
          {/* Top vertical line */}
          <Box h={isTriggerFirstPipe && isLastStep ? 8 : 4}>
            <Divider orientation="vertical" />
          </Box>
          <TouchableTooltip
            label={isDisabled ? '' : 'Add step'}
            placement="right"
            display={isDisabled && !isLastStep ? 'none' : 'flex'}
            marginX="auto"
          >
            <IconButton
              onClick={() => {
                handleProceed()
                posthog.capture('flow_editor:add_step_clicked', {
                  entry_point: 'main',
                })
              }}
              aria-label="Add Step"
              isDisabled={isDisabled || showEmptyAction}
              icon={<BiPlus />}
              variant={isLastStep ? 'outline' : 'clear'}
              size="xs"
              color="interaction.sub.default"
              borderRadius="full"
              pointerEvents={isDisabled ? 'none' : 'auto'}
              _hover={{
                bg: 'interaction.muted.neutral.hover',
              }}
              _active={{
                bg: 'interaction.muted.neutral.active',
              }}
              borderColor={isLastStep ? 'base.divider.strong' : undefined}
              h={8}
            />
          </TouchableTooltip>
          {/* Bottom vertical line */}
          {!isLastStep && (
            <Box h={4}>
              <Divider orientation="vertical" />
            </Box>
          )}

          {isOpen && (
            <FlowStepConfigurationModal
              onClose={onClose}
              isTrigger={false} // Can only add an action all the time
              isLastStep={isLastStep}
              prevStep={step}
            />
          )}
        </>
      )}

      <UnsavedChangesAlert
        cancelRef={cancelRef}
        isOpen={isWarningOpen}
        onClose={onWarningClose}
        onLeave={handleLeave}
      />
    </Box>
  )
}
