import type { FormControlOptions, SystemStyleObject } from '@chakra-ui/react'
import type { UseComboboxPropGetters, UseComboboxState } from 'downshift'
import type { MutableRefObject, RefObject } from 'react'
import { createContext, useContext } from 'react'
import type { VirtuosoHandle } from 'react-virtuoso'

import type { ComboboxItem } from './types'

export interface SharedSelectContextReturnProps<
  Item extends ComboboxItem = ComboboxItem,
> {
  /** Set to true to enable search, defaults to `true` */
  isSearchable?: boolean
  /** Set to true to allow clearing of input, defaults to `true` */
  isClearable?: boolean
  /** Nothing found label. Defaults to "No matching results" */
  nothingFoundLabel?: string
  /** Markdown shown in the menu when the dropdown has no options. */
  noOptionsMessage?: string | null
  /** aria-label for clear button. Defaults to "Clear selection" */
  clearButtonLabel?: string
  /**
   * Placeholder to show in the input field.
   * Defaults to "Select an option".
   * Set to `null` to hide the placeholder.
   */
  placeholder?: string | null
  /** ID of input itself, for a11y purposes */
  name: string
  /** Item data used to render items in dropdown */
  items: Item[]
  size?: 'xs' | 'sm' | 'md' | 'lg'
  /*
   * SPECIAL CASES for Plumber
   */
  /** Allow dropdown options to reload upon clicking refresh. Defaults to false */
  onRefresh?: (() => void) | null
  isRefreshLoading?: boolean
  /** Controls if user can add one arbitrary item of their choosing. */
  freeSolo?: boolean
  /** Set to true to remove the border of the Input. defaults to `false` */
  isBorderless?: boolean
  /** Shows the selected item's description beside its label. Defaults to `false`. */
  showSelectedDescription?: boolean
  /** Text shown before the selected item's label, e.g. to mark it as an example. */
  selectedLabelPrefix?: string
}

interface SelectContextReturn<Item extends ComboboxItem = ComboboxItem>
  extends
    UseComboboxPropGetters<Item>,
    UseComboboxState<Item>,
    Required<SharedSelectContextReturnProps<Item>>,
    FormControlOptions {
  isItemSelected: (item: ComboboxItem) => boolean
  closeMenu: () => void
  toggleMenu: () => void
  selectItem: (item: Item) => void
  styles: Record<string, SystemStyleObject>
  isFocused: boolean
  setIsFocused: (isFocused: boolean) => void
  inputRef?: MutableRefObject<HTMLInputElement | null>
  /** aria-describedby to be attached to the combobox input, if any. */
  inputAria?: {
    id: string
    label: string
  }
  resetInputValue: () => void
  /** Ref for list virtualization */
  virtualListRef: RefObject<VirtuosoHandle>
  /** Height to assign to virtual list */
  virtualListHeight: number
  /** Whether new option is being created */
  isCreatingNewOption?: boolean
}

export const SelectContext = createContext<SelectContextReturn | undefined>(
  undefined,
)

export const useSelectContext = () => {
  const context = useContext(SelectContext)

  if (context === undefined) {
    throw new Error(
      `useSelectContext must be used within a SelectContextProvider`,
    )
  }

  return context
}
