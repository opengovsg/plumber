import type { ComboboxItem } from '../types'

export const itemIsObject = (
  item: ComboboxItem,
): item is Exclude<ComboboxItem, string | null> =>
  !!item && typeof item !== 'string'

export const itemToValue = <Item extends ComboboxItem>(item?: Item): string => {
  if (!item) {
    return ''
  }

  if (!itemIsObject(item)) {
    return item
  }

  return item.value
}

export const isItemAddNew = <Item extends ComboboxItem>(item: Item): boolean =>
  itemIsObject(item) && !!item.isAddNew

export const isItemHint = <Item extends ComboboxItem>(item: Item): boolean =>
  itemIsObject(item) && !!item.isHint

export const itemToLabelString = <Item extends ComboboxItem>(
  item?: Item,
): string | JSX.Element => {
  if (!item) {
    return ''
  }

  if (!itemIsObject(item)) {
    return item
  }

  return item.label ?? item.value
}

export const itemToIcon = <Item extends ComboboxItem>(item?: Item) => {
  if (!item || !itemIsObject(item)) {
    return
  }

  return item.icon
}

export const itemToBadge = <Item extends ComboboxItem>(item?: Item) => {
  if (!item || !itemIsObject(item)) {
    return
  }

  return item.badge
}

export const isItemDisabled = <Item extends ComboboxItem>(
  item: Item,
): boolean => itemIsObject(item) && !!item.disabled

export const itemToDescriptionString = <Item extends ComboboxItem>(
  item: Item,
): string | undefined => (itemIsObject(item) ? item.description : undefined)
