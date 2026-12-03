import { useMutation, useQuery } from '@apollo/client'
import { Center, useDisclosure } from '@chakra-ui/react'
import { useIsMobile } from '@opengovsg/design-system-react'
import type {
  IApp,
  IExecutionStep,
  IJSONObject,
  IStepConfig,
} from '@plumber/types'
import type { ReactNode } from 'react'
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import PrimarySpinner from '@/components/PrimarySpinner'
import type { VariableInfoMap } from '@/components/RichTextEditor/utils'
import { genVariableInfoMap } from '@/components/RichTextEditor/utils'
import type {
  ExecutionStep,
  UpdateStepMutation,
} from '@/graphql/__generated__/graphql'
import client from '@/graphql/client'
import type { EditorFlow, EditorStep } from '@/graphql/editor-flow'
import { CREATE_STEP } from '@/graphql/mutations/create-step'
import { EXECUTE_STEP } from '@/graphql/mutations/execute-step'
import { UPDATE_STEP } from '@/graphql/mutations/update-step'
import { GET_FLOW } from '@/graphql/queries/get-flow'
import { GET_TEST_EXECUTION_STEPS } from '@/graphql/queries/get-test-execution-steps'
import { captureFlowEvent } from '@/helpers/capture-flow-event'
import {
  clearEditorEventFlow,
  clearEditorEventStep,
  setEditorEventFlow,
  setEditorEventStep,
} from '@/helpers/editor-event-context'
import { getSendModeChange, toIsoTimestamp } from '@/helpers/postman-send-mode'
import {
  isForEachStep,
  isIfThenStep,
  SELF_END_STEP_SENTINEL,
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
} from '@/helpers/toolbox'
import type { StepWithVariables } from '@/helpers/variables'
import { extractVariables } from '@/helpers/variables'
import { useApps } from '@/hooks/useApps'

interface OnCreateStepOptions {
  previousBlockId?: string
  // Runs before the GET_FLOW refetch, so a failed refetch cannot hide a saved step.
  onSaved?: (step: { id: string }) => void
}

// The fields onUpdateStep sends. Callers pass a GET_FLOW step or form values with a new connection.
export interface EditorStepUpdate {
  id: string
  key: string | null
  appKey: string | null
  parameters: IJSONObject
  connection: { id?: string | null } | null
  config: { stepName?: string | null } | null
  status?: string
}

// UPDATE_STEP's result. Lets a caller act on a save before GET_FLOW refetches.
export type SavedStep = NonNullable<UpdateStepMutation['updateStep']> & {
  id: string
}

interface IEditorContextValue {
  flow: EditorFlow
  flowId: string
  readOnly: boolean
  testExecutionSteps: IExecutionStep[]
  currentStepId: string | null
  hasEditPermission: boolean
  hasForEach: boolean
  hasIfThen: boolean
  currentTestExecutionStep: IExecutionStep | null
  isDrawerOpen: boolean
  isMobile: boolean
  isEmptyPipe: boolean
  isTestExecuting: boolean
  shouldWarnOnLeave: boolean
  stepsWithVars: StepWithVariables[]
  varInfoMap: VariableInfoMap
  executeTestStep: ({
    testRunMetadata,
    stepId,
  }: {
    testRunMetadata?: Record<string, unknown>
    stepId?: string | null
  }) => Promise<void>
  onDrawerOpen: () => void
  onDrawerClose: () => void
  setCurrentStepId: (stepId: string | null) => void
  setShouldWarnOnLeave: (shouldWarnOnLeave: boolean) => void
  onCreateStep: (
    previousStepId: string,
    appKey: string,
    eventKey: string,
    connectionId?: string,
    config?: IStepConfig,
    options?: OnCreateStepOptions,
  ) => Promise<{ id: string }>
  onUpdateStep: (
    step: EditorStepUpdate,
    onCompleted?: () => void,
  ) => Promise<SavedStep>
  allApps: IApp[]
  resetForm: () => void
  saveDirtyStepRef: React.MutableRefObject<(() => Promise<SavedStep>) | null>
  resetTimestamp: number
  isLoading: boolean
  hasFlowTransfer: boolean
}

export const EditorContext = createContext<IEditorContextValue>({
  flow: {} as EditorFlow,
  flowId: '',
  currentStepId: null,
  hasEditPermission: false,
  hasForEach: false,
  hasIfThen: false,
  currentTestExecutionStep: null,
  isDrawerOpen: false,
  isMobile: false,
  isEmptyPipe: false,
  isTestExecuting: false,
  shouldWarnOnLeave: false,
  stepsWithVars: [],
  readOnly: false,
  testExecutionSteps: [],
  varInfoMap: new Map(),
  onCreateStep: () => Promise.resolve({ id: '' }),
  onDrawerClose: () => null,
  onDrawerOpen: () => null,
  onUpdateStep: () => Promise.resolve({ id: '' }),
  executeTestStep: () => Promise.resolve(),
  setCurrentStepId: () => null,
  setShouldWarnOnLeave: () => null,
  allApps: [],
  resetForm: () => null,
  saveDirtyStepRef: { current: null },
  resetTimestamp: 0,
  isLoading: true,
  hasFlowTransfer: false,
})

interface EditorProviderProps {
  children: ReactNode
  flow: EditorFlow
  shouldWarnOnLeave: boolean
  setShouldWarnOnLeave: (shouldWarnOnLeave: boolean) => void
  resetFormRef?: React.MutableRefObject<(() => void) | null>
}

export const EditorProvider = ({
  flow,
  shouldWarnOnLeave,
  setShouldWarnOnLeave,
  resetFormRef,
  children,
}: EditorProviderProps) => {
  const isMobile = useIsMobile()
  const saveDirtyStepRef = useRef<(() => Promise<SavedStep>) | null>(null)

  // flow transfer phase 1: add check to prevent user from publishing pipe after submitting request
  const requestedEmail = flow?.pendingTransfer?.newOwner.email ?? ''
  const hasFlowTransfer = requestedEmail !== ''
  const readOnly = hasFlowTransfer || flow?.active || flow?.role === 'viewer'

  const flowId = flow.id
  const [currentStepId, setCurrentStepId] = useState<string | null>(null)
  const [resetTimestamp, setResetTimestamp] = useState<number>(Date.now())

  // Use REST API for apps data (faster than GraphQL due to caching)
  const { data: allApps, loading: isLoadingAllApps } = useApps()

  const steps = flow?.steps ?? []

  const isEmptyPipe =
    steps.length <= 2 && steps.every((s) => s.key === null && s.appKey === null)

  const hasForEach = flow?.steps.some((step) => isForEachStep(step))
  const hasIfThen = flow?.steps.some((step: EditorStep) => isIfThenStep(step))

  const { data, loading: isLoadingTestExecutionSteps } = useQuery<{
    getTestExecutionSteps: IExecutionStep[]
  }>(GET_TEST_EXECUTION_STEPS, {
    variables: {
      flowId,
    },
  })

  const testExecutionSteps = useMemo(
    () => data?.getTestExecutionSteps ?? [],
    [data],
  )

  const [stepsWithVars, varInfoMap] = useMemo(() => {
    const stepsWithVars = extractVariables(
      testExecutionSteps,
      undefined,
      allApps,
    )

    const info = genVariableInfoMap(stepsWithVars)

    return [stepsWithVars, info]
  }, [testExecutionSteps, allApps])

  const currentTestExecutionStep = useMemo(
    () =>
      testExecutionSteps.find(
        (executionStep) => executionStep.stepId === currentStepId,
      ) ?? null,
    [testExecutionSteps, currentStepId],
  )

  /**
   * Right drawer state
   */
  const {
    isOpen: isDrawerOpen,
    onOpen: onDrawerOpen,
    onClose: onDrawerClose,
  } = useDisclosure()

  useEffect(() => {
    setEditorEventFlow(flowId)

    return clearEditorEventFlow
  }, [flowId])

  const drawerStep = isDrawerOpen
    ? steps.find((step) => step.id === currentStepId)
    : undefined

  const drawerStepId = drawerStep?.id
  const drawerStepAppKey = drawerStep?.appKey
  const drawerStepActionKey = drawerStep?.key
  useEffect(() => {
    if (!drawerStepId) {
      return
    }

    setEditorEventStep({
      id: drawerStepId,
      appKey: drawerStepAppKey,
      key: drawerStepActionKey,
    })

    return clearEditorEventStep
  }, [drawerStepId, drawerStepAppKey, drawerStepActionKey])

  /**
   * CreateStep mutation
   */

  const [createStep, { loading: isCreatingStep }] = useMutation(CREATE_STEP, {
    refetchQueries: [GET_FLOW],
  })

  // Add a step to the flow with the given appKey and eventKey
  const onCreateStep = useCallback(
    async (
      previousStepId: string,
      appKey: string,
      eventKey: string,
      connectionId?: string,
      config?: IStepConfig,
      options?: OnCreateStepOptions,
    ) => {
      const isIfThen =
        appKey === TOOLBOX_APP_KEY && eventKey === TOOLBOX_ACTIONS.IfThen

      const mutationInput = {
        previousStep: {
          id: previousStepId,
        },
        // Set only from an if-then block's add-after affordance, so the
        // backend can place the step after the block and pin an if-then V1
        // block's extent.
        previousBlockId: options?.previousBlockId,
        flow: {
          id: flowId,
          updatedAt: flow.updatedAt,
        },
        appKey,
        key: eventKey,
        connection: { id: connectionId },
        // The real id doesn't exist until after insert, so the backend
        // resolves the sentinel into a self-reference in the same createStep
        // transaction — no separate updateStep round-trip, no marker-absent
        // window.
        config: isIfThen
          ? { ...config, endStepId: SELF_END_STEP_SENTINEL }
          : config,
      }

      const createdStep = await createStep({
        variables: { input: mutationInput },
      })

      const newStep = createdStep.data.createStep
      setCurrentStepId(newStep.id)
      options?.onSaved?.(newStep)

      // we refetch GET_FLOW after everything is completed
      await client.refetchQueries({ include: [GET_FLOW] })

      return { id: newStep.id }
    },
    [createStep, flow, flowId],
  )

  /**
   * UpdateStep mutation
   */
  const [updateStep, { loading: isUpdatingStep }] = useMutation(UPDATE_STEP)

  const onUpdateStep = useCallback(
    async (step: EditorStepUpdate, onCompleted?: () => void) => {
      const mutationInput: Record<string, unknown> = {
        id: step.id,
        key: step.key,
        parameters: step.parameters,
        connection: {
          id: step.connection?.id,
        },
        flow: {
          id: flowId,
          updatedAt: flow.updatedAt,
        },
        config: {
          // NOTE: check for undefined to allow empty string, which defaults to the action/trigger name
          ...(step.config?.stepName !== undefined && {
            stepName: step.config?.stepName,
          }),
        },
        ...(step.status !== undefined && { status: step.status }),
      }

      if (step.appKey) {
        mutationInput.appKey = step.appKey
      }

      const previous = flow.steps?.find((s) => s.id === step.id)
      const updatedStep = await updateStep({
        variables: { input: mutationInput },
        onCompleted: () => onCompleted?.(),
      })

      const sendModeChange = getSendModeChange(previous, step)
      if (sendModeChange) {
        captureFlowEvent({
          name: 'flow_editor:send_mode_saved',
          properties: {
            ...sendModeChange,
            step_id: step.id,
            step_created_at: toIsoTimestamp(previous?.createdAt),
            flow_published: !!flow.active,
          },
        })
      }

      const savedStep = updatedStep.data?.updateStep
      const id = savedStep?.id

      if (!id) {
        throw new Error(`updateStep returned no step for ${step.id}`)
      }

      return { ...savedStep, id }
    },
    [flow, flowId, updateStep],
  )

  /**
   * Test execution step
   */
  const [executeStep, { loading: isTestExecuting }] = useMutation(
    EXECUTE_STEP,
    {
      awaitRefetchQueries: true,
      refetchQueries: [GET_TEST_EXECUTION_STEPS, GET_FLOW],
      update(cache, { data }) {
        // If last execution step is successful, it means the test run is successful
        // Update the step status to completed without refreshing
        const lastExecutionStep: ExecutionStep = data?.executeStep

        if (lastExecutionStep.status === 'success') {
          const stepCache = cache.identify({
            __typename: 'Step',
            id: currentStepId,
          })

          cache.modify({
            id: stepCache,
            fields: {
              status: () => 'completed',
            },
          })
        }
      },
    },
  )

  const executeTestStep = useCallback(
    async ({
      testRunMetadata,
      stepId = currentStepId,
    }: {
      testRunMetadata?: Record<string, unknown>
      stepId?: string | null
    }) => {
      if (!stepId) {
        throw new Error('Step ID is required')
      }

      try {
        await executeStep({
          variables: {
            input: {
              stepId,
              testRunMetadata,
            },
          },
        })
      } catch (error) {
        console.error(error)
      }
    },
    [executeStep, currentStepId],
  )

  // Force the Form to remount by changing its key when discarding changes
  const resetForm = useCallback(() => {
    setResetTimestamp(Date.now())
  }, [])

  // Set the resetForm function in the ref so EditorLayout can access it
  useEffect(() => {
    if (resetFormRef) {
      resetFormRef.current = resetForm
    }
  }, [resetForm, resetFormRef])

  if (isLoadingAllApps) {
    return (
      <Center height="100vh" position="fixed" width="full" top={0} left={0}>
        <PrimarySpinner fontSize="4xl" />
      </Center>
    )
  }

  return (
    <EditorContext.Provider
      value={{
        allApps,
        currentStepId,
        hasEditPermission: flow.role === 'owner' || flow.role === 'editor',
        hasForEach,
        hasIfThen,
        isDrawerOpen,
        isMobile,
        isEmptyPipe,
        flow,
        flowId,
        currentTestExecutionStep,
        isTestExecuting,
        readOnly,
        shouldWarnOnLeave,
        stepsWithVars,
        testExecutionSteps,
        varInfoMap,
        executeTestStep,
        onCreateStep,
        onDrawerOpen,
        onDrawerClose,
        onUpdateStep,
        setCurrentStepId,
        setShouldWarnOnLeave,
        resetForm,
        saveDirtyStepRef,
        resetTimestamp,
        isLoading:
          isLoadingAllApps ||
          isLoadingTestExecutionSteps ||
          isCreatingStep ||
          isUpdatingStep,
        hasFlowTransfer,
      }}
    >
      {children}
    </EditorContext.Provider>
  )
}
