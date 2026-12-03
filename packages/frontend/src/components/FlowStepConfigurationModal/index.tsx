import { Modal, ModalContent, ModalOverlay } from '@chakra-ui/react'
import type { IAction, IApp, ITrigger } from '@plumber/types'
import { useContext } from 'react'

import type { EditorStep } from '@/graphql/editor-flow'

import ChooseAndAddConnection from './ChooseAndAddConnection'
import ChooseAppAndEvent from './ChooseAppAndEvent'
import {
  FlowStepConfigurationContext,
  FlowStepConfigurationContextProvider,
} from './FlowStepConfigurationContext'
import type { AnchorPlacement } from './helpers/anchor-placement'
import InvalidModalScreen from './InvalidModalScreen'
import LoadingOverlay from './LoadingOverlay'

interface FlowStepConfigurationModalProps {
  onClose: () => void
  isTrigger: boolean
  isLastStep: boolean
  // for updating of an existing step
  step?: EditorStep
  app?: IApp
  event?: ITrigger | IAction
  prevStep?: EditorStep
  // Set only when launched from an if-then block's add-after affordance.
  previousBlockId?: string
  // Set only by launchers whose anchor step misrepresents where their new step
  // lands relative to an if-then block. See AnchorPlacement.
  anchorPlacement?: AnchorPlacement
}

function FlowStepConfigurationModalContent({
  onClose,
}: {
  onClose: () => void
}): JSX.Element {
  const { modalState } = useContext(FlowStepConfigurationContext)
  const { currentScreen } = modalState

  if (currentScreen === 'choose-app' || currentScreen === 'choose-event') {
    return <ChooseAppAndEvent onClose={onClose} />
  }
  if (
    currentScreen === 'choose-connection' ||
    currentScreen === 'add-connection' ||
    currentScreen === 'configure-excel-connection' ||
    currentScreen === 'configure-databricks-connection'
  ) {
    return <ChooseAndAddConnection onClose={onClose} />
  }
  return <InvalidModalScreen />
}

// Connection screens end in a full-width button, so the bottom padding matches its 24px side inset.
const BOTTOM_PADDING: Record<string, number> = {
  'choose-app': 4,
  'choose-connection': 6,
  'add-connection': 6,
}

function FlowStepConfigurationModalShell({
  onClose,
}: {
  onClose: () => void
}): JSX.Element {
  const { modalState } = useContext(FlowStepConfigurationContext)

  return (
    <ModalContent
      maxW="600px"
      maxH="min(720px, 92vh)"
      overflow="hidden"
      borderRadius="lg"
      pt={8}
      pb={BOTTOM_PADDING[modalState.currentScreen] ?? 8}
      position="relative"
    >
      <FlowStepConfigurationModalContent onClose={onClose} />
      <LoadingOverlay />
    </ModalContent>
  )
}

// Event and configure screens hold unsaved input, so they ignore outside clicks.
// While a submission is pending, every exit is blocked, or its callback would add the step after the modal closed.
function FlowStepConfigurationModalFrame({
  onClose,
}: {
  onClose: () => void
}): JSX.Element {
  const { modalState } = useContext(FlowStepConfigurationContext)
  const isConnectionScreen =
    modalState.currentScreen === 'choose-connection' ||
    modalState.currentScreen === 'add-connection'
  const isBusy = modalState.isLoading || modalState.isAddingConnection

  return (
    <Modal
      isCentered
      isOpen={true}
      onClose={onClose}
      closeOnOverlayClick={
        (modalState.currentScreen === 'choose-app' || isConnectionScreen) &&
        !isBusy
      }
      closeOnEsc={!isBusy}
      size="xl"
      scrollBehavior="inside"
      autoFocus={false}
    >
      <ModalOverlay bg="base.canvas.overlay" />
      <FlowStepConfigurationModalShell onClose={onClose} />
    </Modal>
  )
}

/**
 * This modal appears in two scenarios
 * 1. Adding a new step
 * 2. Editing the initial trigger or action of an empty flow
 */
export default function FlowStepConfigurationModal(
  props: FlowStepConfigurationModalProps,
): JSX.Element {
  const {
    onClose,
    isTrigger,
    isLastStep,
    step,
    app,
    event,
    prevStep,
    previousBlockId,
    anchorPlacement,
  } = props

  return (
    <FlowStepConfigurationContextProvider
      isTrigger={isTrigger}
      isLastStep={isLastStep}
      app={app}
      event={event}
      prevStep={prevStep}
      previousBlockId={previousBlockId}
      anchorPlacement={anchorPlacement}
      step={step}
    >
      <FlowStepConfigurationModalFrame onClose={onClose} />
    </FlowStepConfigurationContextProvider>
  )
}
