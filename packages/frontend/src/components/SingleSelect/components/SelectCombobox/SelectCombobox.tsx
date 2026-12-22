import {
  Flex,
  Icon,
  InputGroup,
  Stack,
  Text,
  useMergeRefs,
} from '@chakra-ui/react'
import { Input } from '@opengovsg/design-system-react'
import { forwardRef, useCallback, useEffect, useMemo, useState } from 'react'

import { removeProblematicWhitespace } from '@/components/RichTextEditor/utils'

import { useSelectContext } from '../../SelectContext'
import {
  itemToDescriptionString,
  itemToIcon,
  itemToLabelString,
} from '../../utils/itemUtils'
import { ComboboxClearButton } from './ComboboxClearButton'
import { ToggleChevron } from './ToggleChevron'

export const SelectCombobox = forwardRef<HTMLInputElement>(
  (_props, ref): JSX.Element => {
    const {
      toggleMenu,
      selectedItem,
      getInputProps,
      styles,
      isDisabled,
      isSearchable,
      isReadOnly,
      isInvalid,
      inputValue,
      isRequired,
      placeholder,
      isRefreshLoading,
      isCreatingNewOption,
      isOpen,
      resetInputValue,
      inputRef,
      isClearable,
      size,
      isBorderless,
      showSelectedDescription,
      selectedLabelPrefix,
    } = useSelectContext()

    const mergedInputRef = useMergeRefs(inputRef, ref)

    const [hasOptionsLoadedOnce, setHasOptionsLoadedOnce] = useState(false)
    const isInitialLoading = !hasOptionsLoadedOnce && isRefreshLoading

    useEffect(() => {
      if (!isRefreshLoading) {
        setHasOptionsLoadedOnce(true)
      }
    }, [isRefreshLoading])

    const selectedItemMeta = useMemo(
      () => ({
        icon: itemToIcon(selectedItem),
        label: itemToLabelString(selectedItem),
        description: showSelectedDescription
          ? itemToDescriptionString(selectedItem)
          : undefined,
      }),
      [selectedItem, showSelectedDescription],
    )

    const handleToggleMenu = useCallback(() => {
      if (isReadOnly || isDisabled) {
        return
      }

      return toggleMenu()
    }, [isDisabled, isReadOnly, toggleMenu])

    const textToDisplay = useMemo(() => {
      if (isInitialLoading) {
        return 'Fetching options...'
      }

      if (isCreatingNewOption) {
        return 'Creating...'
      }

      if (selectedItem) {
        // A template string would turn a JSX label into "[object Object]".
        return selectedLabelPrefix ? (
          <>
            {selectedLabelPrefix}
            {selectedItemMeta.label}
          </>
        ) : (
          selectedItemMeta.label
        )
      }

      return ''
    }, [
      isCreatingNewOption,
      isInitialLoading,
      selectedItem,
      selectedItemMeta.label,
      selectedLabelPrefix,
    ])

    return (
      <Flex>
        <InputGroup
          size={size}
          pos="relative"
          display="grid"
          marginInlineEnd={isClearable ? '-1px' : undefined}
          _focusWithin={{
            zIndex: 1,
          }}
          gridTemplateColumns="1fr"
        >
          <Stack
            visibility={inputValue || isInitialLoading ? 'hidden' : 'initial'}
            direction="row"
            spacing="1rem"
            aria-disabled={isDisabled}
            sx={styles.selected}
            aria-hidden
          >
            {selectedItemMeta.icon ? (
              <Icon
                sx={styles.icon}
                as={selectedItemMeta.icon}
                aria-disabled={isDisabled}
              />
            ) : null}
            <Text noOfLines={1}>
              {textToDisplay}
              {selectedItem && selectedItemMeta.description && (
                <Text as="span" color="base.content.medium">
                  {' · '}
                  {selectedItemMeta.description}
                </Text>
              )}
            </Text>
          </Stack>
          <Input
            isInvalid={isInvalid}
            placeholder={textToDisplay ? '' : placeholder}
            sx={{
              ...styles.field,
              cursor: isSearchable ? 'text' : 'pointer',
              ...(isBorderless && {
                border: 'none',
              }),
            }}
            {...getInputProps({
              onClick: handleToggleMenu,
              onBlur: () => !isOpen && resetInputValue(),
              ref: mergedInputRef,
              disabled: isDisabled,
              readOnly: !isSearchable || isReadOnly,
              required: isRequired,
              'aria-expanded': !!isOpen,
              // NOTE: we need to sanitise here because
              // the form's fieldValue is separate from this inputValue
              value: removeProblematicWhitespace(inputValue),
            })}
          />
          <ToggleChevron />
        </InputGroup>
        <ComboboxClearButton />
      </Flex>
    )
  },
)

SelectCombobox.displayName = 'SelectCombobox'
