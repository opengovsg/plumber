import { FormControl } from '@chakra-ui/react'
import {
  FormErrorMessage,
  FormLabel,
  MultiSelect as DSMultiSelect,
} from '@opengovsg/design-system-react'
import type { TDataOutMetadatumType } from '@plumber/types'
import { useContext, useMemo } from 'react'
import { Controller, useFormContext } from 'react-hook-form'
import Markdown from 'react-markdown'

import { EditorContext } from '@/contexts/Editor'
import { StepExecutionsContext } from '@/contexts/StepExecutions'

import extractVariablesAsItems from './helpers/extract-variables-as-items'

interface MultiSelectProps {
  name: string
  label?: string
  description?: string
  required?: boolean
  placeholder?: string
  variableTypes?: TDataOutMetadatumType[]
}

/**
 * @deprecated this component is unused
 * -------------------------------------
 * Currently only supports multiple select from variables.
 * FUTURE: single select, hard coded options, freeSolo
 */
const MultiSelect = (props: MultiSelectProps): React.ReactElement => {
  const {
    name,
    label,
    description,
    required = false,
    variableTypes = null,
    placeholder = null,
  } = props

  const { control } = useFormContext()
  const { priorExecutionSteps } = useContext(StepExecutionsContext)
  const { allApps, readOnly } = useContext(EditorContext)

  const items = useMemo(
    () => extractVariablesAsItems(priorExecutionSteps, variableTypes, allApps),
    [priorExecutionSteps, variableTypes, allApps],
  )

  return (
    <Controller
      name={name}
      rules={{ required }}
      control={control}
      defaultValue={[]}
      render={({
        field: { onChange, value: values },
        fieldState: { error },
      }) => (
        <FormControl isInvalid={!!error}>
          {label && (
            <FormLabel
              isRequired={required}
              description={
                description && (
                  <Markdown linkTarget="_blank">{description}</Markdown>
                )
              }
            >
              {label}
            </FormLabel>
          )}
          <DSMultiSelect
            placeholder={placeholder}
            items={items}
            values={values}
            name={name}
            fixedItemHeight={68}
            onChange={(newValues) =>
              // Sort to prevent footgun where undefined array ordering messes
              // up later actions. Example:
              //   1. Multiselect has ["apple", "oranges"] selected.
              //   2. User puts the 1st element of the multiselect as another
              //      action's variable.
              //      - e.g. {{step.multi-select-field.0}}
              //   3. User changes selection to ["oranges", "watermelon"].
              //   4. User regrets choosing watermelon, decides to revert back
              //      to apples and oranges.
              //      - But this time, he ticks the boxes in reverse order from
              //        how he ticked in step 1.
              //      - Multiselect now has ["oranges", "apple"] selected.
              //   5. User's pipe now starts outputting "oranges" instead of
              //      "apple", although to the user, it seems like nothing has
              //      changed.
              onChange(newValues.sort())
            }
            isReadOnly={readOnly}
          />
          {error && <FormErrorMessage>{error.message}</FormErrorMessage>}
        </FormControl>
      )}
    />
  )
}

export default MultiSelect
