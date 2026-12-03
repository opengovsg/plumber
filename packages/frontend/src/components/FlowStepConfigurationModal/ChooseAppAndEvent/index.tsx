import { useLazyQuery } from '@apollo/client'
import { type IAction, IApp, ITrigger } from '@plumber/types'
import { usePostHog } from 'posthog-js/react'
import { useCallback, useContext } from 'react'

import { EditorContext } from '@/contexts/Editor'
import { MrfContext } from '@/contexts/MrfContext'
import client from '@/graphql/client'
import { GET_APP_CONNECTIONS } from '@/graphql/queries/get-app-connections'
import { GET_FLOW } from '@/graphql/queries/get-flow'
import { getMrfApprovalConfig } from '@/helpers/formsg'
import {
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
  useIfThenV2Initializer,
} from '@/helpers/toolbox'

import { pickDatabricksConnection } from '../ChooseAndAddConnection/databricks-reconnect-connections'
import {
  APP_ALLOWING_EMPTY_CONNECTION,
  DATABRICKS_APP_KEY,
  EXCEL_APP_KEY,
} from '../constants'
import {
  FlowStepConfigurationContext,
  ModalScreen,
  type PickSource,
} from '../FlowStepConfigurationContext'
import { getIntentKey } from '../helpers/step-intents'
import InvalidModalScreen from '../InvalidModalScreen'
import ChooseApp from './ChooseApp'
import ChooseEvent from './ChooseEvent'

const SYSTEM_ADDED_CONFIGURE_SCREEN: Record<string, ModalScreen> = {
  [EXCEL_APP_KEY]: 'configure-excel-connection',
  [DATABRICKS_APP_KEY]: 'configure-databricks-connection',
}

type ChooseAppAndEventProps = {
  onClose: () => void
}

export default function ChooseAppAndEvent(props: ChooseAppAndEventProps) {
  const { onClose } = props
  const posthog = usePostHog()

  const {
    onUpdateStep,
    onCreateStep,
    allApps,
    onDrawerOpen,
    setCurrentStepId,
    flow,
    flowId,
  } = useContext(EditorContext)

  const {
    modalState,
    patchModalState,
    prevStep,
    isTrigger,
    step,
    previousBlockId,
  } = useContext(FlowStepConfigurationContext)
  const { approvalBranches } = useContext(MrfContext)

  const { currentScreen, selectedApp } = modalState

  const apps: IApp[] = allApps.filter((app: IApp) =>
    isTrigger ? !!app.triggers?.length : !!app.actions?.length,
  )

  const [fetchAppConnections] = useLazyQuery(GET_APP_CONNECTIONS)

  const [initializeIfThenV2] = useIfThenV2Initializer()

  /**
   * Note: App without connections will skip the connection modal screen (custom-api included)
   * App with connections will be directed to the connection modal screen
   * Exception: M365 will go through a different configuration screen if not verified before.
   * Else (once verified before), it will skip the connection modal screen.
   */
  const onSelectAppEvent = useCallback(
    async (
      app: IApp,
      triggerOrAction: ITrigger | IAction,
      // Passed directly because patchModalState has not re-rendered yet when ChooseApp picks.
      pickSource: PickSource | null = modalState.pickSource,
    ) => {
      const configureScreen = SYSTEM_ADDED_CONFIGURE_SCREEN[app.key]
      let systemConnection: { id?: string; verified?: boolean } | null = null
      if (configureScreen) {
        patchModalState({ isLoading: true })
        const { data: appConnectionsData } = await fetchAppConnections({
          variables: {
            key: app.key,
            flowId,
            ensureDatabricksNew: app.key === DATABRICKS_APP_KEY,
          },
        }).finally(() => patchModalState({ isLoading: false }))
        const connections = appConnectionsData?.getApp?.connections ?? []
        systemConnection =
          app.key === DATABRICKS_APP_KEY
            ? (pickDatabricksConnection(connections) ?? null)
            : (connections[0] ?? null)

        if (connections.length > 1 && app.key === EXCEL_APP_KEY) {
          console.error(
            'Multiple connections found for Excel. Please visit https://go.gov.sg/plumber-support for assistance.',
          )
        }

        if (
          app.auth &&
          !triggerOrAction.noAuthRequired &&
          !systemConnection?.verified
        ) {
          patchModalState({
            selectedApp: app,
            selectedEvent: triggerOrAction,
            selectedConnectionId: systemConnection?.id,
            currentScreen: configureScreen,
          })
          return
        }
      } else if (
        app.auth &&
        !triggerOrAction.noAuthRequired &&
        app.key !== APP_ALLOWING_EMPTY_CONNECTION
      ) {
        patchModalState({
          selectedApp: app,
          selectedEvent: triggerOrAction,
          currentScreen: 'choose-connection',
        })
        return
      }

      // If the app has no connections, create or update a new step and close the modal
      // Exception: M365 will auto connect if verified once...
      const captureStepCreated = (stepId: string) => {
        if (!pickSource) {
          return
        }
        posthog.capture('flow_step_created', {
          flow_id: flowId,
          step_id: stepId,
          app_key: app.key,
          action_key: triggerOrAction.key,
          category: getIntentKey(app),
          pick_source: pickSource,
          is_trigger: isTrigger,
          via_connection_screen: false,
        })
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
            app.key,
            triggerOrAction.key,
            systemConnection?.id || undefined,
            approvalConfig && { approval: approvalConfig },
            {
              previousBlockId,
              onSaved: (savedStep) => captureStepCreated(savedStep.id),
            },
          )
          newStepId = createdStep.id
        } else if (step) {
          // This part of the code happens when updating an empty step
          // account for the if-then edge case
          if (
            app.key === TOOLBOX_APP_KEY &&
            triggerOrAction.key === TOOLBOX_ACTIONS.IfThen
          ) {
            const ifThen = await initializeIfThenV2(step, flow.updatedAt)
            newStepId = ifThen.id
            captureStepCreated(newStepId)
          } else {
            const updatedStep = await onUpdateStep({
              ...step,
              appKey: app.key,
              key: triggerOrAction.key,
              connection: {
                id: systemConnection?.id || undefined,
              },
            })
            newStepId = updatedStep.id
            captureStepCreated(newStepId)
          }
        }
        if (!prevStep && step) {
          // we refetch GET_FLOW after everything is completed
          await client.refetchQueries({ include: [GET_FLOW] })
        }
        onClose()
        onDrawerOpen()
        setCurrentStepId(newStepId)
      } catch (error) {
        posthog.captureException(error, {
          feature: 'add_step_modal',
          app_key: app.key,
          action_key: triggerOrAction.key,
        })
      } finally {
        patchModalState({ isLoading: false })
      }
    },
    [
      posthog,
      modalState.pickSource,
      isTrigger,
      fetchAppConnections,
      flow.updatedAt,
      flowId,
      patchModalState,
      prevStep,
      previousBlockId,
      step,
      onClose,
      onDrawerOpen,
      setCurrentStepId,
      approvalBranches,
      onCreateStep,
      initializeIfThenV2,
      onUpdateStep,
    ],
  )

  if (currentScreen === 'choose-app') {
    return <ChooseApp apps={apps} onSelectAppEvent={onSelectAppEvent} />
  } else if (selectedApp && currentScreen === 'choose-event') {
    return <ChooseEvent onSelectAppEvent={onSelectAppEvent} />
  } else {
    return <InvalidModalScreen />
  }
}
