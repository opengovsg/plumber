import { Flex, ModalBody, ModalHeader } from '@chakra-ui/react'
import {
  Button,
  Infobox,
  ModalCloseButton,
} from '@opengovsg/design-system-react'
import { useContext, useState } from 'react'

import MarkdownRenderer from '@/components/MarkdownRenderer'
import { EditorContext } from '@/contexts/Editor'
import { LaunchDarklyContext } from '@/contexts/LaunchDarkly'

import BackButton from '../BackButton'
import { DEFAULT_CHOOSE_CONNECTION_LABEL } from '../constants'
import { FlowStepConfigurationContext } from '../FlowStepConfigurationContext'
import { getSelectableActions } from '../helpers/selectable-actions'
import InvalidModalScreen from '../InvalidModalScreen'
import ChooseConnectionDropdown from './ChooseConnectionDropdown'
import ConnectionHeader from './ConnectionHeader'
import { ConnectionDropdownOption } from './option-generator'
import SetConnectionButton from './SetConnectionButton'
import { subtitleMdComponents } from './subtitleMdComponents'

interface ChooseConnectionProps {
  appConnectionsLoading: boolean
  hasAppConnectionsError: boolean
  onRetryAppConnections: () => Promise<unknown>
  connectionOptions: ConnectionDropdownOption[]
  handleConnectionChange: (
    value: string,
    shouldRefetch: boolean,
  ) => Promise<void>
  onCreateOrUpdateStep: (connectionId: string) => Promise<void>
}

export default function ChooseConnection(
  props: ChooseConnectionProps,
): JSX.Element {
  const {
    appConnectionsLoading,
    hasAppConnectionsError,
    onRetryAppConnections,
    connectionOptions,
    handleConnectionChange,
    onCreateOrUpdateStep,
  } = props
  const { readOnly } = useContext(EditorContext)
  const { getFlagValue } = useContext(LaunchDarklyContext)

  const { modalState, patchModalState, step } = useContext(
    FlowStepConfigurationContext,
  )
  const { selectedApp, selectedConnectionId } = modalState
  const connectionModalLabel = selectedApp?.auth?.connectionModalLabel

  const isStepAbsent = !step?.key || !step?.appKey

  const [isRetrying, setIsRetrying] = useState(false)
  // Apollo does not set loading on refetch by default.
  const onRetry = async () => {
    setIsRetrying(true)
    try {
      await onRetryAppConnections()
    } catch {
      // The query error stays set, so the Retry button stays on screen.
    } finally {
      setIsRetrying(false)
    }
  }

  // New users have nothing to pick, so send them straight to setting one up.
  // A failed fetch also yields no options, so it must not count as having none.
  const hasNoConnections =
    !appConnectionsLoading &&
    !hasAppConnectionsError &&
    connectionOptions.length === 0 &&
    !selectedConnectionId &&
    !readOnly &&
    selectedApp?.auth?.connectionType === 'user-added'
  const onAddNewConnection = () =>
    patchModalState({ currentScreen: 'add-connection' })

  const onBack = () => {
    if (!selectedApp) {
      return
    }

    const triggersOrActions = selectedApp.triggers
      ? selectedApp.triggers
      : getSelectableActions(selectedApp, getFlagValue)
    if (triggersOrActions.length === 1) {
      patchModalState({
        currentScreen: 'choose-app',
        selectedApp: null,
        selectedEvent: null,
        selectedConnectionId: '',
      })
    } else {
      patchModalState({
        currentScreen: 'choose-event',
        selectedEvent: null,
      })
    }
  }

  if (!selectedApp) {
    return <InvalidModalScreen />
  }

  return (
    <>
      {/* Hide back button only if step has both the key and appKey */}
      <ModalHeader pt={0} mt={isStepAbsent ? -4 : 0}>
        {isStepAbsent && <BackButton onBack={onBack} />}
        <ConnectionHeader
          selectedApp={selectedApp}
          headerText={
            connectionModalLabel?.chooseConnectionLabel ??
            DEFAULT_CHOOSE_CONNECTION_LABEL
          }
          subtitle={
            hasNoConnections && (
              <MarkdownRenderer
                source={
                  `You don't have a ${selectedApp.name} connection yet.\n` +
                  (selectedApp.authDocUrl
                    ? `Set one up to add this step. Learn more in [our guide](${selectedApp.authDocUrl}).`
                    : 'Set one up to add this step.')
                }
                components={subtitleMdComponents}
              />
            )
          }
        />
      </ModalHeader>
      <ModalCloseButton
        mt={2}
        size="xs"
        colorScheme="secondary"
        // Matches the 20px chevron on the Back button.
        sx={{ svg: { boxSize: '20px' } }}
      />

      <ModalBody pb={0}>
        {hasAppConnectionsError ? (
          <Flex flexDir="column" gap={4}>
            <Infobox variant="error">
              {`We couldn't load your ${selectedApp.name} connections.`}
            </Infobox>
            <Button
              isFullWidth
              isLoading={isRetrying}
              onClick={onRetry}
              data-test="retry-connections-button"
            >
              Retry
            </Button>
          </Flex>
        ) : hasNoConnections ? (
          <Button
            isFullWidth
            onClick={onAddNewConnection}
            data-test="set-up-connection-button"
          >
            {`Set up ${selectedApp.name} connection`}
          </Button>
        ) : (
          <Flex flexDir="column" alignItems="center" gap={6}>
            <Flex w="100%" flexDir="column" gap={4}>
              <ChooseConnectionDropdown
                isDisabled={readOnly || appConnectionsLoading}
                connectionOptions={connectionOptions}
                onChange={handleConnectionChange}
                value={selectedConnectionId}
                application={selectedApp}
                onAddNewConnection={onAddNewConnection}
              />
              <SetConnectionButton
                onNextStep={async () =>
                  await onCreateOrUpdateStep(selectedConnectionId)
                }
                readOnly={readOnly}
                isNewStep={!step?.appKey || !step?.key}
              />
            </Flex>
          </Flex>
        )}
      </ModalBody>
    </>
  )
}
