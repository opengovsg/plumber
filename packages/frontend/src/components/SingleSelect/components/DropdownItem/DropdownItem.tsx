import { Flex, Icon, ListItem, Text } from '@chakra-ui/react'
import { dataAttr } from '@chakra-ui/utils'
import { useMemo } from 'react'

import { useSelectContext } from '../../SelectContext'
import type { ComboboxItem } from '../../types'
import {
  isItemDisabled,
  isItemHint,
  itemToBadge,
  itemToDescriptionString,
  itemToIcon,
  itemToLabelString,
} from '../../utils/itemUtils'
import { DropdownItemTextHighlighter } from './DropdownItemTextHighlighter'

export interface DropdownItemProps {
  item: ComboboxItem
  index: number
}

export const DropdownItem = ({
  item,
  index,
}: DropdownItemProps): JSX.Element => {
  const { getItemProps, isItemSelected, inputValue, styles } =
    useSelectContext()

  const { icon, label, description, isDisabled, isActive, badge, isHint } =
    useMemo(
      () => ({
        icon: itemToIcon(item),
        label: itemToLabelString(item),
        description: itemToDescriptionString(item),
        isDisabled: isItemDisabled(item),
        isActive: isItemSelected(item),
        badge: itemToBadge(item),
        isHint: isItemHint(item),
      }),
      [isItemSelected, item],
    )

  if (isHint) {
    return (
      <ListItem
        {...getItemProps({
          item,
          index,
          disabled: true,
        })}
        role="presentation"
        pointerEvents="none"
        sx={styles.emptyItem}
      >
        {label}
      </ListItem>
    )
  }

  return (
    <ListItem
      sx={styles.item}
      data-active={dataAttr(isActive)}
      {...getItemProps({
        item,
        index,
        disabled: isDisabled,
      })}
    >
      <Flex justifyContent="space-between" alignItems="center">
        <Flex flexDir="column" w="100%">
          {/* The badge wraps below a long label instead of truncating it. */}
          <Flex
            columnGap={1.5}
            rowGap={1}
            alignItems="center"
            flexWrap={badge ? 'wrap' : 'nowrap'}
          >
            {icon ? <Icon as={icon} sx={styles.icon} /> : null}
            <Text
              minWidth={0}
              maxW="100%"
              flexShrink={badge ? 0 : 1}
              textOverflow="ellipsis"
              whiteSpace="nowrap"
              overflowX="hidden"
            >
              {typeof label === 'string' ? (
                <DropdownItemTextHighlighter
                  inputValue={inputValue ?? ''}
                  textToHighlight={label}
                />
              ) : (
                label
              )}
            </Text>
            {badge}
          </Flex>
          {description && (
            <Text
              sx={{
                ...styles.itemDescription,
                ...(isDisabled ? { color: 'red.500' } : {}),
              }}
            >
              <DropdownItemTextHighlighter
                inputValue={inputValue ?? ''}
                textToHighlight={description}
              />
            </Text>
          )}
        </Flex>
      </Flex>
    </ListItem>
  )
}
