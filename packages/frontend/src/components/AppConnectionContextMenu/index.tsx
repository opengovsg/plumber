import {
  Menu,
  MenuButton,
  MenuItem,
  MenuList,
  Portal,
  Text,
} from '@chakra-ui/react'
import { IconButton } from '@opengovsg/design-system-react'
import * as React from 'react'
import { BiDotsHorizontalRounded } from 'react-icons/bi'
import { Link } from 'react-router-dom'

import * as URLS from '@/config/urls'

interface Action {
  type: 'test' | 'edit' | 'delete' | 'viewFlows'
}

interface ContextMenuProps {
  appKey: string
  connectionId: string
  // Whether the app's auth opted into credential editing.
  // Comes from the backend via GetAppConnections.
  supportsConnectionEdit?: boolean
  // Deleting a connection used by a published pipe strands its executions.
  hasPublishedFlows?: boolean
  onMenuOpen?: () => void
  onMenuItemClick: (event: React.MouseEvent, action: Action) => void
}

export default function ContextMenu(
  props: ContextMenuProps,
): React.ReactElement {
  const {
    appKey,
    connectionId,
    supportsConnectionEdit,
    hasPublishedFlows,
    onMenuOpen,
    onMenuItemClick,
  } = props

  const createActionHandler = React.useCallback(
    (action: Action) =>
      function clickHandler(event: React.MouseEvent) {
        onMenuItemClick(event, action)
      },
    [onMenuItemClick],
  )

  return (
    <Menu onOpen={onMenuOpen}>
      <MenuButton
        as={IconButton}
        aria-label="More options"
        size="md"
        variant="clear"
        colorScheme="default"
        icon={<BiDotsHorizontalRounded />}
        justifyContent="center"
        alignItems="center"
      />
      {/* Not adding a portal causes the menu list to add a weird height to the parent */}
      <Portal>
        <MenuList my={-1}>
          <MenuItem
            as={Link}
            to={URLS.APP_FLOWS_FOR_CONNECTION(appKey, connectionId)}
            onClick={createActionHandler({ type: 'viewFlows' })}
          >
            View pipes
          </MenuItem>

          <MenuItem onClick={createActionHandler({ type: 'test' })}>
            Test connection
          </MenuItem>

          {supportsConnectionEdit ? (
            <MenuItem onClick={createActionHandler({ type: 'edit' })}>
              Edit connection
            </MenuItem>
          ) : null}

          <MenuItem
            onClick={createActionHandler({ type: 'delete' })}
            color="red.500"
            isDisabled={hasPublishedFlows}
            // Keeps the item in keyboard navigation so its reason is reachable.
            // Chakra still blocks the click while isDisabled is set.
            isFocusable
            flexDir="column"
            alignItems="flex-start"
          >
            Delete
            {hasPublishedFlows ? (
              <Text
                maxW="xs"
                whiteSpace="normal"
                textAlign="left"
                textStyle="caption-2"
                color="base.content.medium"
              >
                Unpublish the pipes using this connection or switch their
                connection before deleting.
              </Text>
            ) : null}
          </MenuItem>
        </MenuList>
      </Portal>
    </Menu>
  )
}
