import type { IAction, IApp, IJSONObject, ITrigger } from '@plumber/types'

import {
  isForEachStep as checkForEachStep,
  isIfThenStep as checkIfThenStep,
} from '@/helpers/toolbox'

// The fields getStepName reads, so editor, execution and AI Builder steps all fit.
interface NamedStep {
  appKey?: string | null
  key?: string | null
  type?: string
  parameters?: IJSONObject
  config?: { stepName?: string | null; endStepId?: string | null } | null
}

export default function getStepName(
  allApps: IApp[],
  step: NamedStep | undefined,
  // The editor hides an if-then V1 step's branchName input, so its title
  // carries the name instead.
  combineV1BranchName = false,
) {
  if (!step) {
    return {
      stepName: '',
      defaultStepName: '',
    }
  }

  const { appKey, key, type } = step
  const customStepName = step.config?.stepName

  // IfThen and ForEach are toolbox steps that don't need app lookup
  if (checkIfThenStep(step)) {
    const isV2 = step.config?.endStepId != null
    const branchName = step.parameters?.branchName as string | undefined

    if (!isV2 && combineV1BranchName && branchName) {
      return {
        stepName: customStepName
          ? `${branchName} (${customStepName})`
          : branchName,
        defaultStepName: branchName,
      }
    }

    return {
      stepName: customStepName || 'If',
      defaultStepName: 'If',
    }
  }

  if (checkForEachStep(step)) {
    return {
      stepName: customStepName || 'Repeat',
      defaultStepName: 'Repeat',
    }
  }

  const isTrigger = type === 'trigger'

  const apps: IApp[] = allApps?.filter((app: IApp) =>
    isTrigger ? !!app.triggers?.length : !!app.actions?.length,
  )

  const app = apps?.find((currentApp: IApp) => currentApp.key === appKey)

  const actionsOrTriggers: (ITrigger | IAction)[] =
    (isTrigger ? app?.triggers : app?.actions) || []

  const selectedActionOrTrigger = actionsOrTriggers.find(
    (actionOrTrigger: IAction | ITrigger) => actionOrTrigger.key === key,
  )

  const defaultStepName = selectedActionOrTrigger?.name

  const stepName =
    customStepName ||
    defaultStepName ||
    app?.name ||
    (isTrigger ? 'This step starts your pipe' : undefined) ||
    (appKey ? appKey.charAt(0).toUpperCase() + appKey.slice(1) : '')

  return {
    stepName,
    defaultStepName,
  }
}
