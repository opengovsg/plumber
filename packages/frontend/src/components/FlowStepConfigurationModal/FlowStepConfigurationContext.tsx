// generate a context for the flow step configuration modal

import { IAction, IApp, ITrigger } from '@plumber/types'
import { createContext, useCallback, useState } from 'react'

import type { EditorStep } from '@/graphql/editor-flow'

import type { AnchorPlacement } from './helpers/anchor-placement'

interface FlowStepConfigurationContextValue {
  modalState: ModalState
  patchModalState: (modalState: Partial<ModalState>) => void
  isTrigger: boolean
  isLastStep: boolean
  prevStep?: EditorStep
  prevStepId?: string
  step?: EditorStep
  // Set only when the modal is launched from an if-then block's add-after
  // affordance. Sent on the CREATE_STEP so the backend places the new step
  // after the named block and (for an if-then V1 block) pins its extent.
  previousBlockId?: string
  // Set only by the affordances whose anchor step misrepresents where their
  // new step lands relative to an if-then block. See AnchorPlacement.
  anchorPlacement?: AnchorPlacement
}

export const FlowStepConfigurationContext =
  createContext<FlowStepConfigurationContextValue>({
    modalState: {
      currentScreen: 'choose-app',
      selectedApp: null,
      selectedEvent: null,
      selectedConnectionId: '',
      isLoading: false,
      isAddingConnection: false,
      expandedIntentKey: null,
      returnFocusAppKey: null,
      pickSource: null,
      appListBodyHeight: null,
    },
    patchModalState: () => null,
    isTrigger: false,
    isLastStep: false,
    step: undefined,
  })

export type ModalScreen =
  | 'choose-app'
  | 'choose-event'
  | 'choose-connection'
  | 'add-connection'
  | 'configure-excel-connection'
  | 'configure-databricks-connection'

export type PickSource = 'card' | 'search' | 'list'

export type ModalState = {
  currentScreen: ModalScreen
  selectedApp: IApp | null
  selectedEvent: ITrigger | IAction | null
  selectedConnectionId: string
  isLoading: boolean
  // Kept here so the modal blocks outside clicks while authentication runs, before isLoading is set.
  isAddingConnection: boolean
  // Kept here because the app list unmounts on the event screen, and Back should
  // restore the open intent and the focused app.
  expandedIntentKey: string | null
  returnFocusAppKey: string | null
  // Kept here because the connection screens create the step after the picker unmounts.
  // Only the picker sets it, so a null value means the step was not added from the picker.
  pickSource: PickSource | null
  // Measured once with every intent collapsed. Re-measuring after Back would
  // include the restored open intent and pin the modal too tall.
  appListBodyHeight: number | null
}

interface FlowStepConfigurationContextProps {
  step?: EditorStep
  app?: IApp
  event?: ITrigger | IAction
  isTrigger: boolean
  isLastStep: boolean
  prevStep?: EditorStep
  previousBlockId?: string
  anchorPlacement?: AnchorPlacement
  children: React.ReactNode
}

export const FlowStepConfigurationContextProvider = ({
  step,
  app,
  event,
  isTrigger,
  isLastStep,
  prevStep,
  previousBlockId,
  anchorPlacement,
  children,
}: FlowStepConfigurationContextProps) => {
  const [modalState, setModalState] = useState<ModalState>({
    currentScreen: app && event ? 'choose-connection' : 'choose-app',
    selectedApp: app ?? null,
    selectedEvent: event ?? null,
    selectedConnectionId: step?.connection?.id ?? '',
    isLoading: false,
    isAddingConnection: false,
    expandedIntentKey: null,
    returnFocusAppKey: null,
    pickSource: null,
    appListBodyHeight: null,
  })

  const patchModalState = useCallback((newState: Partial<ModalState>) => {
    setModalState((prevState) => ({ ...prevState, ...newState }))
  }, [])

  return (
    <FlowStepConfigurationContext.Provider
      value={{
        modalState,
        patchModalState,
        isTrigger,
        isLastStep,
        prevStep,
        prevStepId: prevStep?.id,
        step,
        previousBlockId,
        anchorPlacement,
      }}
    >
      {children}
    </FlowStepConfigurationContext.Provider>
  )
}
