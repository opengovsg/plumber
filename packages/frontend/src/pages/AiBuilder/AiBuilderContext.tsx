import { useQuery } from '@apollo/client'
import { Center } from '@chakra-ui/react'
import { datadogRum } from '@datadog/browser-rum'
import { useIsMobile } from '@opengovsg/design-system-react'
import type {
  IApp,
  IExecutionStep,
  IStep,
  IStepApprovalBranch,
} from '@plumber/types'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import PrimarySpinner from '@/components/PrimarySpinner'
import * as URLS from '@/config/urls'
import { GET_TEST_EXECUTION_STEPS } from '@/graphql/queries/get-test-execution-steps'
import { filterStepsByApprovalBranch } from '@/helpers/formsg'
import { extractVariables } from '@/helpers/variables'
import { useApps } from '@/hooks/useApps'
import type { Message, PipeStatePart } from '@/hooks/useChatStream'

import {
  buildPreviewItems,
  isApprovalPreviewStep,
} from './components/StepsPreview/helpers/previewItems'
import type {
  PreviewItem,
  PreviewStep,
} from './components/StepsPreview/helpers/previewItems'
import { toPreviewStep } from './components/StepsPreview/helpers/toPreviewStep'
import { toProposalSteps } from './components/StepsPreview/helpers/toProposalSteps'
import type { PipeNames } from './helpers'
import {
  getWorkflowKey,
  withWorkflowPipeNames,
  type WorkflowOutput,
} from './workflows'

export interface AIBuilderDraftState {
  flowName: string
  chatInput: string
  chatMessages: Message[]
  // output can be populated (IStep values) or the initial empty state (empty strings)
  // oxlint-disable-next-line typescript/no-explicit-any
  output: Record<string, any>
  // Every pipe the AI created this session, in tab order. `output` holds the
  // one shown in the preview.
  workflows?: WorkflowOutput[]
  /**
   * Unique id for this chat session, used as the Langfuse session id. Optional on the
   * type because a draft persisted before this field existed may not have one; that
   * case is left as-is rather than backfilled (see createNewChatDraft in new-chat.ts
   * for where a fresh chatId is actually minted).
   */
  chatId?: string
  // Human-readable overrides for opaque parameter values (e.g. a resolved
  // Slack channel name), keyed by stepId then parameter key. Display-only —
  // never persisted server-side, so it's carried in the same draft blob as
  // the rest of the session to survive a refresh.
  parameterLabelsByStepId?: Record<string, Record<string, string>>
  // Names of pipes the user selected. Kept on the client so the name never reaches the model.
  pipeNames?: PipeNames
}

interface AIBuilderSharedProps extends AIBuilderDraftState {
  clearPersistedState: () => void
  setChatState: (state: AIBuilderDraftState) => void
  rememberPipeName: (pipeId: string, name: string) => void
}

type AiBuilderStep = PreviewStep

interface AIBuilderContextValue extends AIBuilderSharedProps {
  allApps: IApp[]
  triggerStep: IStep | null
  // Only the steps on the approval path the user selected, numbered the way
  // the editor numbers them.
  steps: AiBuilderStep[]
  // The selected path of each MRF approval step. Absent for a pipe without one.
  approvalBranches: Record<string, IStepApprovalBranch>
  setApprovalBranch: (stepId: string, branch: IStepApprovalBranch) => void
  isMobile: boolean
  workflows: WorkflowOutput[]
  selectWorkflow: (workflowKey: string) => void
  actionSteps: IStep[]
  // The action steps grouped into If blocks and a for-each body, the way the
  // editor draws them.
  previewItems: PreviewItem[]
  // DataDog RUM Session ID so we can associate the trace with the RUM
  ddSessionId: string
  // Unique id for this chat session, used as the Langfuse session id
  chatId: string
  isDrawerOpen: boolean
  setIsDrawerOpen: (open: boolean) => void
  // Real output-field labels (from dataOutMetadata) and their test-executed
  // values, keyed the same way as the {{step.<id>.<path>}} placeholders —
  // only populated for steps that have actually been test-executed. Labels
  // fall back to a naive transform elsewhere; values simply aren't shown.
  variableLabelsByPath: Map<string, string>
  variableValuesByPath: Map<string, string>
  refetchTestExecutionSteps: () => Promise<unknown>
}

const AiBuilderContext = createContext<AIBuilderContextValue | undefined>(
  undefined,
)

export const useAiBuilderContext = () => {
  const context = useContext(AiBuilderContext)

  if (!context) {
    throw new Error(
      'useAiBuilderContext must be used within a AiBuilderContextProvider',
    )
  }

  return context
}

interface AiBuilderContextProviderProps extends AIBuilderSharedProps {
  children: React.ReactNode
}

export const AiBuilderContextProvider = ({
  children,
  flowName = 'Build with AI', // default to Build with AI if no flow name is provided
  chatInput,
  chatMessages,
  output,
  workflows = [],
  chatId,
  parameterLabelsByStepId = {},
  clearPersistedState,
  setChatState,
  pipeNames,
  rememberPipeName,
}: AiBuilderContextProviderProps) => {
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const location = useLocation()
  const ddSessionId = datadogRum.getInternalContext()?.session_id ?? ''

  const [isDrawerOpen, setIsDrawerOpen] = useState(false)

  // Update drawer state when isMobile or output changes (handles async isMobile hook)
  useEffect(() => {
    const hasSteps = output?.pipeId
      ? Array.isArray(output?.steps) && output.steps.length > 0
      : Boolean(output?.trigger || output?.actions?.length)

    const shouldOpen = !isMobile && hasSteps

    if (shouldOpen !== isDrawerOpen) {
      setIsDrawerOpen(shouldOpen)
    }

    // NOTE: re-trigger based on changes to isMobile
    // oxlint-disable-next-line react/exhaustive-deps
  }, [isMobile])

  // Same navigate-with-state pattern as useChatStream, so the choice also
  // survives a refresh and the next onFinish does not overwrite it.
  const selectWorkflow = useCallback(
    (workflowKey: string) => {
      const workflow = workflows.find((w) => getWorkflowKey(w) === workflowKey)

      if (!workflow) {
        return
      }

      navigate(`${URLS.EDITOR}/ai`, {
        state: { ...location.state, output: workflow },
        replace: true,
      })
    },
    [workflows, navigate, location.state],
  )

  const { data: allApps, loading: isLoadingAllApps } = useApps()

  /**
   * NOTE: process the steps that have been returned by Pair
   * as if its in the Editor, but a lot simpler
   */
  const allSteps = useMemo((): AiBuilderStep[] => {
    // Phase 2b+: DB-backed pipe state — steps already have correct positions
    if (output?.pipeId && Array.isArray(output?.steps)) {
      return (output as PipeStatePart['data']).steps.map(toPreviewStep)
    }

    // Phase 2a (proposal) and legacy path
    return toProposalSteps(output?.trigger, output?.actions || [])
  }, [output])

  const [selectedApprovalBranches, setSelectedApprovalBranches] = useState<
    Record<string, IStepApprovalBranch>
  >({})

  const approvalBranches = useMemo(
    () =>
      Object.fromEntries(
        allSteps
          .filter(isApprovalPreviewStep)
          .map((step) => [
            step.id,
            selectedApprovalBranches[step.id] ?? 'approve',
          ]),
      ),
    [allSteps, selectedApprovalBranches],
  )

  const setApprovalBranch = useCallback(
    (stepId: string, branch: IStepApprovalBranch) =>
      setSelectedApprovalBranches((prev) => ({ ...prev, [stepId]: branch })),
    [],
  )

  const steps = useMemo(
    () =>
      filterStepsByApprovalBranch(allSteps, approvalBranches).map(
        (step, index) => ({ ...step, position: index + 1 }),
      ),
    [allSteps, approvalBranches],
  )

  const triggerStep = steps[0] ?? null
  const previewItems = useMemo(() => buildPreviewItems(steps.slice(1)), [steps])

  const { data: testExecutionStepsData, refetch: refetchTestExecutionSteps } =
    useQuery<{ getTestExecutionSteps: IExecutionStep[] }>(
      GET_TEST_EXECUTION_STEPS,
      {
        variables: { flowId: output?.pipeId },
        skip: !output?.pipeId,
      },
    )

  // Only override the naive parseParameterValue label when the app actually
  // defined a real one — extractVariables falls back to the raw lodash path
  // itself when a field has no metadata label, which is worse than the
  // naive transform, not better. Values have no such fallback: they're only
  // ever populated for steps that have actually been test-executed.
  const { variableLabelsByPath, variableValuesByPath } = useMemo(() => {
    const labels = new Map<string, string>()
    const values = new Map<string, string>()

    const stepsWithVars = extractVariables(
      testExecutionStepsData?.getTestExecutionSteps ?? [],
      undefined,
      allApps,
    )

    for (const step of stepsWithVars) {
      for (const variable of step.output) {
        const path = variable.name.slice(`step.${step.id}.`.length)

        if (variable.label && variable.label !== path) {
          labels.set(variable.name, variable.label)
        }

        const displayValue = variable.displayedValue ?? variable.value

        if (displayValue != null && displayValue !== '') {
          values.set(variable.name, String(displayValue))
        }
      }
    }

    return { variableLabelsByPath: labels, variableValuesByPath: values }
  }, [testExecutionStepsData, allApps])

  const allPipeNames = useMemo(
    () => withWorkflowPipeNames(pipeNames, workflows),
    [pipeNames, workflows],
  )

  if (isLoadingAllApps) {
    return (
      <Center h="100vh">
        <PrimarySpinner fontSize="4xl" />
      </Center>
    )
  }

  return (
    <AiBuilderContext.Provider
      value={{
        allApps,
        flowName,
        chatInput,
        chatMessages,
        output,
        parameterLabelsByStepId,
        isMobile,
        workflows,
        selectWorkflow,
        steps,
        approvalBranches,
        setApprovalBranch,
        triggerStep,
        actionSteps: output?.pipeId
          ? (output?.steps || []).filter(
              (s: { type: string }) => s.type === 'action',
            )
          : output?.actions || [],
        previewItems,
        ddSessionId,
        chatId: chatId ?? '',
        clearPersistedState,
        setChatState,
        pipeNames: allPipeNames,
        rememberPipeName,
        isDrawerOpen,
        setIsDrawerOpen,
        variableLabelsByPath,
        variableValuesByPath,
        refetchTestExecutionSteps,
      }}
    >
      {children}
    </AiBuilderContext.Provider>
  )
}
