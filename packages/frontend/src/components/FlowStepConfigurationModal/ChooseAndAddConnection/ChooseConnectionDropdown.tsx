import { FormControl } from '@chakra-ui/react'
import { FormLabel } from '@opengovsg/design-system-react'
import type { IApp } from '@plumber/types'
import { useCallback } from 'react'

import { SingleSelect } from '@/components/SingleSelect'

import { DEFAULT_ADD_CONNECTION_LABEL } from '../constants'
import type { ConnectionDropdownOption } from './option-generator'

interface ChooseConnectionDropdownProps {
  isDisabled: boolean
  connectionOptions: ConnectionDropdownOption[]
  onChange: (value: string, shouldRefetch: boolean) => void
  value: string | undefined
  application: IApp
  onAddNewConnection: () => void
}

const ChooseConnectionDropdown = ({
  isDisabled,
  connectionOptions,
  onChange,
  value,
  application,
  onAddNewConnection,
}: ChooseConnectionDropdownProps) => {
  const onSelectionChange = useCallback(
    (value: string) => {
      onChange(value, false)
    },
    [onChange],
  )

  const canAddNew = application?.auth?.connectionType === 'user-added'
  const items = [...connectionOptions]

  return (
    <>
      <FormControl>
        <FormLabel isRequired>Choose connection</FormLabel>
        <SingleSelect
          name="choose-connection"
          colorScheme="secondary"
          isRequired={true}
          isClearable={false}
          isDisabled={isDisabled}
          items={items}
          value={value || ''}
          onChange={onSelectionChange}
          addNew={
            canAddNew
              ? {
                  type: 'modal',
                  label:
                    application?.auth?.connectionModalLabel
                      ?.addConnectionLabel ?? DEFAULT_ADD_CONNECTION_LABEL,
                  onSelected: onAddNewConnection,
                  isCreating: false,
                }
              : undefined
          }
        />
      </FormControl>
    </>
  )
}

export default ChooseConnectionDropdown
