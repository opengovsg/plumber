import apps from '@/apps'
import type Step from '@/models/step'

export const doesActionProcessFiles = (step: Step): boolean => {
  if (!step.appKey || !apps[step.appKey]) {
    return false
  }

  const action = apps[step.appKey].actions?.find((a) => a.key === step.key)

  if (!action || !action.doesFileProcessing) {
    return false
  }

  return action.doesFileProcessing(step)
}
