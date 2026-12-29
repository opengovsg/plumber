import type { FormControlOptions, ThemingProps } from '@chakra-ui/react'
import {
  useFormControlProps,
  useMultiStyleConfig,
  useTheme,
} from '@chakra-ui/react'
import { BxPlus } from '@opengovsg/design-system-react'
import type { DropdownAddNewType } from '@plumber/types'
import { useCombobox } from 'downshift'
import type {
  UseComboboxProps,
  UseComboboxState,
  UseComboboxStateChangeOptions,
} from 'downshift'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { VirtuosoHandle } from 'react-virtuoso'

import { removeProblematicWhitespace } from '../RichTextEditor/utils'
import { VIRTUAL_LIST_ITEM_HEIGHT } from './constants'
import { useLookupItems } from './hooks/useLookupItems'
import { SelectContext } from './SelectContext'
import type { SharedSelectContextReturnProps } from './SelectContext'
import { ADD_NEW_PLACEHOLDER_VALUE } from './types'
import type { ComboboxItem } from './types'
import { defaultFilter } from './utils/defaultFilter'
import {
  isItemAddNew,
  isItemDisabled,
  itemToDescriptionString,
  itemToValue,
} from './utils/itemUtils'

export interface SingleSelectProviderProps<
  Item extends ComboboxItem = ComboboxItem,
>
  extends SharedSelectContextReturnProps<Item>, FormControlOptions {
  /** Controlled selected value */
  value: string
  /** Controlled selected item onChange handler */
  onChange: (value: string) => void
  /** Function based on which items in dropdown are filtered. Default filter filters by fuzzy match. */
  filter?(items: Item[], value: string): Item[]
  /** Initial dropdown opened state. */
  initialIsOpen?: boolean
  /** Props to override default useComboboxProps, if any. */
  comboboxProps?: Partial<UseComboboxProps<Item>>
  /** aria-describedby to be attached to the combobox input, if any. */
  inputAria?: {
    id: string
    label: string
  }
  children: React.ReactNode
  /** Color scheme of component */
  colorScheme?: ThemingProps<'SingleSelect'>['colorScheme']
  fixedItemHeight?: number
  addNew?: {
    label: string
    type: DropdownAddNewType
    onSelected: (value: string) => void
    isCreating: boolean
    validate?: (value: string) => string | null
  }
  isSearchable?: boolean
  isBorderless?: boolean
  showSelectedDescription?: boolean
  selectedLabelPrefix?: string
}

const constructFreeSoloItem = (freeSoloValue: string) => ({
  value: freeSoloValue,
  label: freeSoloValue,
  description: 'Use this custom value',
})

export const SingleSelectProvider = ({
  items: allItems,
  value,
  onChange,
  name,
  filter = defaultFilter,
  nothingFoundLabel = 'No matching results',
  noOptionsMessage = null,
  placeholder = 'Select an option',
  clearButtonLabel = 'Clear selection',
  isClearable = true,
  isSearchable = true,
  initialIsOpen,
  isInvalid: isInvalidProp,
  isReadOnly: isReadOnlyProp,
  isDisabled: isDisabledProp,
  isRequired: isRequiredProp,
  children,
  inputAria,
  colorScheme,
  size: _size,
  comboboxProps = {},
  fixedItemHeight,
  onRefresh = null,
  isRefreshLoading = false,
  freeSolo = false,
  addNew,
  isBorderless = false,
  showSelectedDescription = false,
  selectedLabelPrefix = '',
}: SingleSelectProviderProps): JSX.Element => {
  const theme = useTheme()

  // Required in case size is set in theme, we should respect the one set in theme.
  const size = useMemo(
    () =>
      (_size ?? theme?.components?.SingleSelect?.defaultProps?.size ?? 'md') as
        | 'xs'
        | 'sm'
        | 'md'
        | 'lg',
    [_size, theme?.components?.SingleSelect?.defaultProps?.size],
  )

  const { getItemByValue } = useLookupItems({ rawItems: allItems })

  /**
   * This create the + Add new option at the top
   */
  const allItemsWithAddNewOption = useMemo(() => {
    if (addNew?.type === 'modal') {
      const addNewByModalItem = {
        value: ADD_NEW_PLACEHOLDER_VALUE, // this is not referenced anywhere else
        label: addNew.label,
        isAddNew: true,
        icon: BxPlus,
      }

      return [addNewByModalItem, ...allItems]
    }

    // Inline add-new: show a read-only hint at the bottom while the input is empty
    if (addNew?.type === 'inline') {
      const hintLabel = `Type to ${addNew.label.toLowerCase()}`

      return [
        ...allItems,
        {
          value: hintLabel,
          label: hintLabel,
          disabled: true,
          isHint: true,
        },
      ]
    }

    return allItems
  }, [addNew, allItems])

  const [isFocused, setIsFocused] = useState(false)

  const { isInvalid, isDisabled, isReadOnly, isRequired } = useFormControlProps(
    {
      isInvalid: isInvalidProp,
      isDisabled: isDisabledProp,
      isReadOnly: isReadOnlyProp,
      isRequired: isRequiredProp,
    },
  )

  const getFilteredItems = useCallback(
    (filterValue?: string) => {
      /**
       * If filter string is not empty, we do not show the add new option
       */
      const filtered = filterValue
        ? filter(allItems, filterValue)
        : allItemsWithAddNewOption

      return [...filtered]
    },
    [filter, allItems, allItemsWithAddNewOption],
  )

  const [filteredItems, setFilteredItems] = useState(allItemsWithAddNewOption)

  const memoizedSelectedItem = useMemo(() => {
    const fromItems = getItemByValue(value)

    if (fromItems) {
      return fromItems.item
    }

    const selectedItem = freeSolo && value ? constructFreeSoloItem(value) : null

    return selectedItem
  }, [getItemByValue, value, freeSolo])

  const virtualListRef = useRef<VirtuosoHandle>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const addFreeSoloItem = useCallback(
    (filteredItems: ComboboxItem<string>[], inputValue?: string) => {
      // freeSolo inputValue cannot be null or undefined or blank
      if (inputValue?.trim() && !getItemByValue(inputValue)) {
        filteredItems.push(constructFreeSoloItem(inputValue))
      }
    },
    [getItemByValue],
  )

  const addInlineNewOption = useCallback(
    (filteredItems: ComboboxItem<string>[], inputValue?: string) => {
      if (inputValue?.trim() && !getItemByValue(inputValue)) {
        const validationError = addNew?.validate?.(inputValue.trim())
        filteredItems.push({
          value: ADD_NEW_PLACEHOLDER_VALUE, // this is not referenced anywhere else
          label: inputValue,
          description: validationError ?? addNew?.label ?? 'Create new',
          isAddNew: true,
          icon: BxPlus,
          disabled: !!validationError,
        })
      }
    },
    [addNew, getItemByValue],
  )

  const buildFilteredItems = useCallback(
    (inputValue: string | undefined) => {
      const sanitisedInput = inputValue
        ? removeProblematicWhitespace(inputValue)
        : inputValue // if its undefined, we leave it as is

      const filteredItems = getFilteredItems(sanitisedInput)

      if (freeSolo) {
        addFreeSoloItem(filteredItems, sanitisedInput)
      }

      if (addNew?.type === 'inline') {
        addInlineNewOption(filteredItems, sanitisedInput)
      }

      return filteredItems
    },
    [
      addFreeSoloItem,
      addInlineNewOption,
      addNew?.type,
      freeSolo,
      getFilteredItems,
    ],
  )

  const handleInputChange = useCallback(
    (inputValue: string | undefined) => {
      setFilteredItems(buildFilteredItems(inputValue))
    },
    [buildFilteredItems],
  )

  const stateReducer = useCallback(
    (
      state: UseComboboxState<ComboboxItem>,
      { changes, type }: UseComboboxStateChangeOptions<ComboboxItem>,
    ) => {
      switch (type) {
        // Handle controlled `value` prop changes.
        case useCombobox.stateChangeTypes.ControlledPropUpdatedSelectedItem: {
          // Do nothing if selectedItem is null but yet previous state has inputValue.
          // This suggests that there is some initial input state that we want to keep.
          // This can only happen on first mount, since inputValue will be empty string
          // on future actions.
          if (state.inputValue && !changes.selectedItem) {
            return { ...changes, inputValue: state.inputValue }
          }

          return {
            ...changes,
            // Clear inputValue on item selection
            inputValue: '',
          }
        }

        case useCombobox.stateChangeTypes.InputKeyDownEscape: {
          if (isClearable) {
            return changes
          }

          return {
            ...changes,
            selectedItem: state.selectedItem,
          }
        }

        case useCombobox.stateChangeTypes.FunctionSelectItem:
        case useCombobox.stateChangeTypes.InputKeyDownEnter:
        case useCombobox.stateChangeTypes.InputBlur:
        case useCombobox.stateChangeTypes.ItemClick: {
          return {
            ...changes,
            // Clear inputValue on item selection
            inputValue: '',
            isOpen: false,
          }
        }

        case useCombobox.stateChangeTypes.InputFocus: {
          return {
            ...changes,
            isOpen: false, // keep the menu closed when input gets focused.
          }
        }

        default: {
          return changes
        }
      }
    },
    [isClearable],
  )

  const {
    toggleMenu,
    closeMenu,
    isOpen,
    getLabelProps,
    getMenuProps,
    getInputProps,
    getItemProps,
    getToggleButtonProps,
    highlightedIndex,
    selectItem,
    selectedItem,
    inputValue,
    setInputValue,
    setHighlightedIndex,
  } = useCombobox({
    labelId: `${name}-label`,
    inputId: name,
    defaultInputValue: '',
    defaultHighlightedIndex: 0,
    items: filteredItems,
    initialIsOpen,
    selectedItem: memoizedSelectedItem,
    itemToString: itemToValue,
    onIsOpenChange: ({ isOpen }) => {
      if (!isOpen) {
        reset()
      }
    },
    onHighlightedIndexChange: ({ highlightedIndex }) => {
      if (
        highlightedIndex !== undefined &&
        highlightedIndex >= 0 &&
        virtualListRef.current
      ) {
        virtualListRef.current.scrollIntoView({
          index: highlightedIndex,
        })
      }
    },
    onSelectedItemChange: ({ selectedItem, type }) => {
      // Prevents bringing up addNew modal when tabbing
      if (type === useCombobox.stateChangeTypes.InputBlur) {
        return
      }

      if (!selectedItem) {
        onChange('')
      } else if (!isItemDisabled(selectedItem)) {
        const selectItemValue = itemToValue(selectedItem)

        if (isItemAddNew(selectedItem)) {
          addNew?.onSelected(inputValue)

          return
        }

        onChange(selectItemValue)
      }
    },
    onStateChange: ({ inputValue, type }) => {
      switch (type) {
        case useCombobox.stateChangeTypes.FunctionSetInputValue:
        case useCombobox.stateChangeTypes.InputChange: {
          handleInputChange(inputValue)
          break
        }

        default: {
          return
        }
      }
    },
    stateReducer,
    ...comboboxProps,
  })

  // Items can change while the user types, e.g. when a suggestion arrives late.
  const latestRef = useRef({
    inputValue,
    filteredItems,
    highlightedIndex,
    isOpen,
  })

  useEffect(() => {
    latestRef.current = { inputValue, filteredItems, highlightedIndex, isOpen }
  }, [inputValue, filteredItems, highlightedIndex, isOpen])
  useEffect(() => {
    const latest = latestRef.current
    const nextItems = buildFilteredItems(latest.inputValue)
    setFilteredItems(nextItems)

    // IMPORTANT: Downshift keeps the highlighted index, so Enter would pick whichever item moved there.
    const highlighted = latest.filteredItems[latest.highlightedIndex]

    if (latest.isOpen && highlighted) {
      setHighlightedIndex(
        nextItems.findIndex(
          (item) => itemToValue(item) === itemToValue(highlighted),
        ),
      )
    }
  }, [buildFilteredItems, setHighlightedIndex])

  const isItemSelected = useCallback(
    (item: ComboboxItem) =>
      !!selectedItem && itemToValue(selectedItem) === itemToValue(item),
    [selectedItem],
  )

  const reset = useCallback(() => {
    setFilteredItems(allItemsWithAddNewOption)
    setInputValue('')
  }, [allItemsWithAddNewOption, setInputValue])

  const styles = useMultiStyleConfig('SingleSelect', {
    size,
    isClearable,
    colorScheme,
  })

  const virtualListHeight = useMemo(() => {
    // Size needs to be larger if we have items with descriptions
    const itemsHaveDescription = filteredItems.some((item) =>
      itemToDescriptionString(item),
    )

    const itemHeight =
      fixedItemHeight ??
      VIRTUAL_LIST_ITEM_HEIGHT[itemsHaveDescription ? 'lg' : size]

    // If the total height is less than the max height, just return the total height.
    // Otherwise, return the max height.
    return Math.min(filteredItems.length, 4) * itemHeight
  }, [filteredItems, fixedItemHeight, size])

  return (
    <SelectContext.Provider
      value={{
        isSearchable,
        size,
        isOpen,
        selectedItem,
        isItemSelected,
        toggleMenu,
        closeMenu,
        getInputProps,
        getItemProps,
        getLabelProps,
        getMenuProps,
        getToggleButtonProps,
        selectItem,
        highlightedIndex,
        items: filteredItems,
        nothingFoundLabel,
        noOptionsMessage,
        inputValue,
        isClearable,
        isInvalid,
        isDisabled,
        isReadOnly,
        isRequired,
        name,
        clearButtonLabel,
        placeholder,
        styles,
        isFocused,
        setIsFocused,
        resetInputValue: reset,
        inputAria,
        inputRef,
        virtualListRef,
        virtualListHeight,
        onRefresh,
        isRefreshLoading,
        freeSolo,
        isCreatingNewOption: addNew?.isCreating,
        isBorderless,
        showSelectedDescription,
        selectedLabelPrefix,
      }}
    >
      {children}
    </SelectContext.Provider>
  )
}
