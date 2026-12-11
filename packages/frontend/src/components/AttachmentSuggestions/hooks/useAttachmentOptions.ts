import type { IExecutionStep, TDataOutMetadatumType } from '@plumber/types'
import { useContext, useMemo, useState } from 'react'

import { EditorContext } from '@/contexts/Editor'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'
import type { Flow } from '@/graphql/__generated__/graphql'
import type { StepWithVariables, Variable } from '@/helpers/variables'
import { extractVariables, filterVariables } from '@/helpers/variables'

import type { CheckboxVariable } from '../components/Checkbox'
import { reformatToCheckboxVariables } from '../utils'

export const useAttachmentOptions = (
  flowConfig: Flow['config'],
  priorExecutionSteps: IExecutionStep[],
  variableTypes: TDataOutMetadatumType[] | null,
  disableUpload?: boolean,
) => {
  const { allApps } = useContext(EditorContext)
  const { stepIdToOrder } = useContext(StepsToDisplayContext)
  const [options, setOptions] = useState<CheckboxVariable[]>([])

  const uploadedItems = useMemo(() => {
    const attachmentsConfig = flowConfig?.attachments?.filter(Boolean) ?? []

    return reformatToCheckboxVariables(attachmentsConfig as CheckboxVariable[])
  }, [flowConfig])

  const suggestions = useMemo(() => {
    const filteredVars = filterVariables(
      extractVariables(priorExecutionSteps, stepIdToOrder, allApps),
      (v: Variable) => {
        const variableType = v.type ?? 'text'

        return variableTypes?.includes(variableType) ?? false
      },
    ).map((v) => ({
      ...v,
      // NOTE: add the source to display in the tag
      output: v.output.map((o) => ({ ...o, source: v.name })),
    }))

    setOptions([
      ...filteredVars.reduce((acc: CheckboxVariable[], v) => {
        const { output } = v
        acc.push(...output)

        return acc
      }, []),
      ...uploadedItems,
    ])

    return [
      ...filteredVars,
      disableUpload
        ? null
        : {
            id: 'uploaded',
            name: 'Uploaded attachments',
            output: uploadedItems,
            addNew: true,
          },
    ].filter(Boolean) as StepWithVariables[]
  }, [
    priorExecutionSteps,
    stepIdToOrder,
    allApps,
    uploadedItems,
    variableTypes,
    disableUpload,
  ])

  return {
    options,
    suggestions,
    uploadedItems,
  }
}
