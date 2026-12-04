import { useQuery } from '@apollo/client'
import type { IApp } from '@plumber/types'
import { usePostHog } from 'posthog-js/react'
import { useCallback, useContext, useMemo } from 'react'

import { EditorContext } from '@/contexts/Editor'
import { MrfContext } from '@/contexts/MrfContext'
import client from '@/graphql/client'
import { GET_APP_CONNECTIONS } from '@/graphql/queries/get-app-connections'
import { GET_DYNAMIC_DATA } from '@/graphql/queries/get-dynamic-data'
import { getMrfApprovalConfig } from '@/helpers/formsg'

import { DATABRICKS_APP_KEY, EXCEL_APP_KEY } from '../constants'
import { FlowStepConfigurationContext } from '../FlowStepConfigurationContext'
import { getIntentKey } from '../helpers/step-intents'
import InvalidModalScreen from '../InvalidModalScreen'
import AddConnection from './AddConnection'
import ChooseConnection from './ChooseConnection'
import ConfigureDatabricksConnection from './ConfigureDatabricksConnection'
import ConfigureExcelConnection from './ConfigureExcelConnection'
import { databricksReconnectDropdownConnections } from './databricks-reconnect-connections'
import { optionGenerator } from './option-generator'

interface ChooseAndAddConnectionProps {
  onClose: () => void
}

export default function ChooseAndAddConnection(
  props: ChooseAndAddConnectionProps,
) {
  const { onClose } = props
  const posthog = usePostHog()
  const {
    flow,
    flowId,
    onCreateStep,
    onDrawerOpen,
    onUpdateStep,
    setCurrentStepId,
    executeTestStep,
  } = useContext(EditorContext)
  const {
    modalState,
    patchModalState,
    step,
    prevStep,
    previousBlockId,
    isTrigger,
  } = useContext(FlowStepConfigurationContext)

  const { approvalBranches } = useContext(MrfContext)
  const { currentScreen, selectedApp, selectedEvent } = modalState

  const {
    data,
    loading: appConnectionsLoading,
    refetch,
  } = useQuery(GET_APP_CONNECTIONS, {
    variables: {
      key: selectedApp?.key,
      flowId: flow.id,
      ...(selectedApp?.key === DATABRICKS_APP_KEY
        ? { ensureDatabricksNew: true }
        : {}),
    },
    skip: !selectedApp,
  })

  const connectionOptions = useMemo(() => {
    const appWithConnections = data?.getApp as IApp
    const storedConnectionId = step?.connection?.id
    const listedConnections = appWithConnections?.connections
    const connections =
      appWithConnections?.key === DATABRICKS_APP_KEY
        ? databricksReconnectDropdownConnections(
            listedConnections ?? [],
            storedConnectionId,
          )
        : listedConnections
    const options =
      connections?.map((connection) =>
        optionGenerator(connection, appWithConnections.key),
      ) || []

    return options
  }, [data, step?.connection?.id])

  const handleConnectionChange = useCallback(
    async (connectionId: string, shouldRefetch: boolean) => {
      if (!selectedApp || !selectedEvent) {
        return
      }

      if (shouldRefetch) {
        await refetch()
      }
      patchModalState({ selectedConnectionId: connectionId })
    },
    [selectedApp, selectedEvent, refetch, patchModalState],
  )

  // If the step is not provided, create a new step; else update the existing step
  const onCreateOrUpdateStep = useCallback(
    async (connectionId: string) => {
      if (!selectedApp || !selectedEvent || !connectionId) {
        return
      }

      patchModalState({ isLoading: true })
      let newStepId = null
      try {
        if (prevStep) {
          const approvalConfig = getMrfApprovalConfig({
            previousStep: prevStep,
            approvalBranches: approvalBranches,
          })
          const createdStep = await onCreateStep(
            prevStep.id,
            selectedApp.key,
            selectedEvent.key,
            connectionId,
            approvalConfig && { approval: approvalConfig },
            { previousBlockId },
          )
          newStepId = createdStep.id
          if (modalState.pickSource) {
            posthog.capture('flow_step_created', {
              flow_id: flowId,
              step_id: newStepId,
              app_key: selectedApp.key,
              action_key: selectedEvent.key,
              category: getIntentKey(selectedApp),
              pick_source: modalState.pickSource,
              is_trigger: isTrigger,
              via_connection_screen: true,
            })
          }
        } else if (step) {
          const connectionChanged = connectionId !== step.connection?.id
          const updatedStep = await onUpdateStep({
            ...step,
            appKey: selectedApp.key,
            key: selectedEvent.key,
            connection: {
              id: connectionId,
            },
          })
          newStepId = updatedStep.id
          if (modalState.pickSource) {
            posthog.capture('flow_step_created', {
              flow_id: flowId,
              step_id: newStepId,
              app_key: selectedApp.key,
              action_key: selectedEvent.key,
              category: getIntentKey(selectedApp),
              pick_source: modalState.pickSource,
              is_trigger: isTrigger,
              via_connection_screen: true,
            })
          }
          // The table list is cached by step id. The connection id is not part of that query.
          if (connectionChanged) {
            await client.refetchQueries({ include: [GET_DYNAMIC_DATA] })
          }
        }
        onClose()
        onDrawerOpen()
        setCurrentStepId(newStepId)
        if (selectedApp?.auth?.autoCheckStep && newStepId) {
          // need to deliberately set the step id because
          // closure of executeTestStep may still hold reference to old step id
          executeTestStep({ stepId: newStepId })
        }
      } catch (error) {
        posthog.captureException(error, {
          feature: 'add_step_modal',
          app_key: selectedApp.key,
          action_key: selectedEvent.key,
        })
      } finally {
        patchModalState({ isLoading: false })
      }
    },
    [
      posthog,
      flowId,
      isTrigger,
      modalState.pickSource,
      selectedApp,
      selectedEvent,
      patchModalState,
      prevStep,
      previousBlockId,
      step,
      onClose,
      onDrawerOpen,
      setCurrentStepId,
      approvalBranches,
      onCreateStep,
      onUpdateStep,
      executeTestStep,
    ],
  )

  if (!flowId) {
    return <InvalidModalScreen />
  }

  if (selectedApp && selectedEvent && currentScreen === 'choose-connection') {
    return (
      <ChooseConnection
        appConnectionsLoading={appConnectionsLoading}
        connectionOptions={connectionOptions}
        handleConnectionChange={handleConnectionChange}
        onCreateOrUpdateStep={onCreateOrUpdateStep}
      />
    )
  }
  if (selectedApp && currentScreen === 'add-connection') {
    return (
      <AddConnection
        handleConnectionChange={handleConnectionChange}
        onCreateOrUpdateStep={onCreateOrUpdateStep}
      />
    )
  }

  if (
    selectedApp?.key === EXCEL_APP_KEY &&
    selectedEvent &&
    currentScreen === 'configure-excel-connection'
  ) {
    return (
      <ConfigureExcelConnection
        onBack={() => patchModalState({ currentScreen: 'choose-event' })}
        onCreateOrUpdateStep={onCreateOrUpdateStep}
      />
    )
  }

  if (
    selectedApp?.key === DATABRICKS_APP_KEY &&
    selectedEvent &&
    currentScreen === 'configure-databricks-connection'
  ) {
    return (
      <ConfigureDatabricksConnection
        onBack={() => patchModalState({ currentScreen: 'choose-event' })}
        onCreateOrUpdateStep={onCreateOrUpdateStep}
      />
    )
  }

  return <InvalidModalScreen />
}
