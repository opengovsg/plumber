import { Flex, Text } from '@chakra-ui/react'
import { TouchableTooltip } from '@opengovsg/design-system-react'
import type { IAction } from '@plumber/types'
import { BiFilterAlt, BiGitRepoForked, BiQuestionMark } from 'react-icons/bi'
import { SlLoop } from 'react-icons/sl'

import { LAST_STEP_ONLY_REASON } from '../hooks/useIsAppSelectable'
import AppLogoTile from './AppLogoTile'
import { HighlightedText } from './HighlightedText'
import NewBadge from './NewBadge'

export const TOOLBOX_ACTION_TO_ICON_MAP = {
  onlyContinueIf: BiFilterAlt,
  ifThen: BiGitRepoForked,
  forEach: SlLoop,
}

interface ToolboxEventProps {
  action: IAction
  onSelectAppEvent: () => void
  isDisabled: boolean
  // Defaults to the reason it carried when "last step only" was the toolbox's
  // only rule.
  disabledReason?: string
  searchQuery: string
  // 'list' drops the border so the row can sit inside an intent card.
  variant?: 'card' | 'list'
}

export default function ToolboxEvent(props: ToolboxEventProps): JSX.Element {
  const {
    action,
    isDisabled,
    disabledReason = LAST_STEP_ONLY_REASON,
    onSelectAppEvent,
    searchQuery,
    variant = 'card',
  } = props
  const isList = variant === 'list'
  return (
    <TouchableTooltip
      label={isDisabled ? disabledReason : ''}
      placement="bottom"
      openDelay={100}
      closeDelay={100}
    >
      <Flex
        key={action.key}
        px={4}
        py={4}
        {...(!isList && { borderWidth: '1px', borderRadius: 'lg' })}
        onClick={() => !isDisabled && onSelectAppEvent()}
        opacity={isDisabled ? 0.5 : 1}
        _hover={{
          bg: 'interaction.muted.neutral.hover',
          cursor: isDisabled ? 'not-allowed' : 'pointer',
        }}
        _active={{
          bg: 'interaction.muted.neutral.active',
        }}
        _focusVisible={{
          outline: 'none',
          boxShadow: isDisabled
            ? 'none'
            : `${isList ? 'inset ' : ''}0 0 0 2px var(--chakra-colors-primary-500)`,
        }}
        tabIndex={isDisabled ? -1 : 0} // Make focusable unless disabled
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            onSelectAppEvent()
          }
        }}
      >
        <Flex alignItems="center" gap={4}>
          <AppLogoTile
            icon={
              TOOLBOX_ACTION_TO_ICON_MAP[
                action.key as keyof typeof TOOLBOX_ACTION_TO_ICON_MAP
              ] ?? BiQuestionMark
            }
            isDisabled={isDisabled}
          />

          <Flex flexDir="column" alignItems="flex-start" gap="2px">
            <Flex alignItems="center" gap={2}>
              <Text textStyle="subhead-2" fontWeight="normal">
                <HighlightedText
                  searchQuery={searchQuery}
                  textToHighlight={action.name}
                />
              </Text>
              {action?.isNew && <NewBadge />}
            </Flex>
            <Text
              textStyle="body-2"
              color="base.content.medium"
              textAlign="left"
            >
              <HighlightedText
                searchQuery={searchQuery}
                textToHighlight={action.description ?? ''}
              />
            </Text>
          </Flex>
        </Flex>
      </Flex>
    </TouchableTooltip>
  )
}
