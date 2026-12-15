import { Flex, Icon, Text } from '@chakra-ui/react'
import type { IAction, IApp, ITrigger } from '@plumber/types'
import { BiChevronRight } from 'react-icons/bi'

import AppLogoTile from './AppLogoTile'
import { HighlightedText } from './HighlightedText'
import NewBadge from './NewBadge'

interface AppRowProps {
  app: IApp
  triggersOrActions: (ITrigger | IAction)[]
  isDisabled: boolean
  searchQuery: string
  autoFocus?: boolean
  // 'list' drops the border so the row can sit inside an intent card.
  variant?: 'card' | 'list'
  onSelect: (
    app: IApp,
    singleTriggerOrAction: ITrigger | IAction | null,
  ) => void
}

export default function AppRow(props: AppRowProps): JSX.Element {
  const {
    app,
    triggersOrActions,
    isDisabled,
    searchQuery,
    autoFocus,
    variant = 'card',
    onSelect,
  } = props

  const isList = variant === 'list'

  const singleTriggerOrAction =
    triggersOrActions.length === 1 ? triggersOrActions[0] : null

  return (
    <Flex
      as="button"
      type="button"
      aria-disabled={isDisabled}
      autoFocus={autoFocus}
      w="100%"
      textAlign="left"
      px={4}
      py={4}
      gap={4}
      {...(!isList && {
        borderWidth: '1px',
        borderColor: 'base.divider.medium',
        borderRadius: 'lg',
      })}
      opacity={isDisabled ? 0.5 : 1}
      onClick={() => !isDisabled && onSelect(app, singleTriggerOrAction)}
      justifyContent="space-between"
      alignItems="center"
      _hover={{
        bg: 'interaction.muted.neutral.hover',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
      }}
      _active={{ bg: 'interaction.muted.neutral.active' }}
      _focusVisible={{
        outline: 'none',
        boxShadow: isDisabled
          ? 'none'
          : `${isList ? 'inset ' : ''}0 0 0 2px var(--chakra-colors-primary-500)`,
      }}
    >
      <Flex alignItems="center" gap={4} minW={0}>
        <AppLogoTile src={app.iconUrl} isDisabled={isDisabled} />

        <Flex flexDir="column" alignItems="flex-start" gap="2px" minW={0}>
          <Flex alignItems="center" gap={2}>
            {/* Standalone rows match the intent card titles. Nested rows stay smaller to read as children. */}
            <Text
              textStyle={isList ? 'subhead-2' : 'subhead-1'}
              fontWeight={isList ? 'normal' : undefined}
            >
              <HighlightedText
                searchQuery={searchQuery}
                textToHighlight={app.name}
              />
            </Text>
            {app.isNewApp && <NewBadge />}
          </Flex>
          <Text
            textStyle="body-2"
            color="base.content.medium"
            textAlign="left"
            noOfLines={1}
          >
            <HighlightedText
              searchQuery={searchQuery}
              textToHighlight={app.description ?? ''}
            />
          </Text>
        </Flex>
      </Flex>

      {triggersOrActions.length > 1 && (
        <Icon
          as={BiChevronRight}
          boxSize={5}
          flexShrink={0}
          color="base.content.medium"
        />
      )}
    </Flex>
  )
}
