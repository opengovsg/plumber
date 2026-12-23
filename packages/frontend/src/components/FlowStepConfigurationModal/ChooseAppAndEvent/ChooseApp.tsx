import {
  Box,
  Flex,
  Icon,
  InputGroup,
  InputLeftElement,
  InputRightElement,
  Link,
  ModalBody,
  ModalHeader,
  Text,
} from '@chakra-ui/react'
import { Input, ModalCloseButton } from '@opengovsg/design-system-react'
import type { IAction, IApp, ITrigger } from '@plumber/types'
import fuzzysort from 'fuzzysort'
import { usePostHog } from 'posthog-js/react'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { BiSearch, BiSolidXCircle } from 'react-icons/bi'

import SearchEmptyState from '@/components/SearchEmptyState'
import { getAppFlag } from '@/config/flags'
import * as URLS from '@/config/urls'
import { LaunchDarklyContext } from '@/contexts/LaunchDarkly'
import { TOOLBOX_APP_KEY } from '@/helpers/toolbox'
import { useIsTriggerFirstPipe } from '@/hooks/useIsTriggerFirstPipe'

import {
  FlowStepConfigurationContext,
  type PickSource,
} from '../FlowStepConfigurationContext'
import { searchApps } from '../helpers/search-apps'
import { getReportableSearchQuery } from '../helpers/search-query'
import { getSelectableActions } from '../helpers/selectable-actions'
import { groupAppsByIntent } from '../helpers/step-intents'
import { useIsAppSelectable } from '../hooks/useIsAppSelectable'
import AppRow from './AppRow'
import FeedbackFooter from './FeedbackFooter'
import IntentCard from './IntentCard'
import ToolboxEvent, { TOOLBOX_ACTION_TO_ICON_MAP } from './ToolboxEvent'

const BODY_PADDING_BOTTOM_PX = 16
const SEARCH_EVENT_DEBOUNCE_MS = 1000

interface ChooseAppProps {
  apps: IApp[]
  onSelectAppEvent: (
    app: IApp,
    triggerOrAction: ITrigger | IAction,
    pickSource: PickSource,
  ) => void
}

export default function ChooseApp(props: ChooseAppProps) {
  const { apps, onSelectAppEvent } = props
  const posthog = usePostHog()
  const { getFlagValue } = useContext(LaunchDarklyContext)
  const isTriggerFirstPipe = useIsTriggerFirstPipe()

  const {
    modalState,
    patchModalState,
    isTrigger,
    isLastStep,
    step,
    prevStepId,
    anchorPlacement,
  } = useContext(FlowStepConfigurationContext)

  const appSelectableMap = useIsAppSelectable({
    isLastStep,
    step,
    prevStepId,
    anchorPlacement,
  })

  const [searchQuery, setSearchQuery] = useState('')

  const showIntents = !isTrigger && !searchQuery

  const pickSource: PickSource = searchQuery
    ? 'search'
    : showIntents
      ? 'card'
      : 'list'

  const onSelectApp = useCallback(
    (app: IApp) => {
      patchModalState({
        selectedApp: app,
        currentScreen: 'choose-event',
        pickSource,
      })
    },
    [patchModalState, pickSource],
  )

  const handleSelectOption = useCallback(
    (app: IApp, singleTriggerOrAction: ITrigger | IAction | null) => {
      if (singleTriggerOrAction) {
        patchModalState({ pickSource })
        onSelectAppEvent(app, singleTriggerOrAction, pickSource)
      } else {
        onSelectApp(app)
      }
    },
    [onSelectApp, onSelectAppEvent, patchModalState, pickSource],
  )

  const toolboxActionsToDisplay = useMemo(() => {
    const ldToolboxAppFlag = getAppFlag(TOOLBOX_APP_KEY)

    if (!getFlagValue(ldToolboxAppFlag, false)) {
      return []
    }

    const toolboxApp = apps?.find((app) => app.key === TOOLBOX_APP_KEY)

    const filteredToolboxActions = toolboxApp
      ? getSelectableActions(toolboxApp, getFlagValue)
      : []

    const fuzzySearchToolboxActions = fuzzysort
      .go(searchQuery, filteredToolboxActions, {
        all: true,
        keys: ['name', 'description'],
        threshold: -1000,
      })
      .map((result) => result.obj)

    return fuzzySearchToolboxActions
  }, [apps, getFlagValue, searchQuery])

  const visibleApps: IApp[] = useMemo(() => {
    const filteredApps = apps?.filter((app) => {
      // Filter away apps hidden behind feature flags
      if (!app?.key) {
        return true
      }

      const ldAppFlag = getAppFlag(app.key)

      return getFlagValue(ldAppFlag, true)
    })

    // Note: Separate toolbox app from other apps because we filter toolbox actions separately
    const toolboxApp = filteredApps.find((app) => app.key === TOOLBOX_APP_KEY)

    const nonToolboxApps = filteredApps.filter(
      (app) => app.key !== TOOLBOX_APP_KEY,
    )

    const fuzzySearchApps = searchApps(searchQuery, nonToolboxApps, (app) =>
      getSelectableActions(app, getFlagValue),
    ).filter(
      (app) =>
        (isTrigger ? app.triggers : getSelectableActions(app, getFlagValue))
          ?.length,
    )

    // Add toolbox app back if there are toolbox actions after search and filter
    return toolboxApp && toolboxActionsToDisplay.length > 0
      ? [...fuzzySearchApps, toolboxApp]
      : fuzzySearchApps
  }, [apps, getFlagValue, isTrigger, searchQuery, toolboxActionsToDisplay])

  // The toolbox shows one row per matching action, not one row for the app.
  const resultCount =
    visibleApps.filter((app) => app.key !== TOOLBOX_APP_KEY).length +
    toolboxActionsToDisplay.length

  // Flag or app list changes alter the result count without a new search.
  const lastReportedQueryRef = useRef<string | null>(null)
  useEffect(() => {
    if (!searchQuery || searchQuery === lastReportedQueryRef.current) {
      return
    }

    const timeoutId = setTimeout(() => {
      lastReportedQueryRef.current = searchQuery

      const reportableQuery =
        resultCount === 0 ? getReportableSearchQuery(searchQuery) : undefined

      posthog.capture('flow_editor:add_step_searched', {
        query_length: searchQuery.length,
        result_count: resultCount,
        ...(reportableQuery && { query: reportableQuery }),
      })
    }, SEARCH_EVENT_DEBOUNCE_MS)

    return () => clearTimeout(timeoutId)
  }, [searchQuery, resultCount, posthog])

  const toolboxIcon =
    TOOLBOX_ACTION_TO_ICON_MAP[
      toolboxActionsToDisplay[0]?.key as keyof typeof TOOLBOX_ACTION_TO_ICON_MAP
    ]

  const returningAppKey = modalState.returnFocusAppKey
  // autoFocus runs on every mount, so a row remounted by search or a card
  // toggle would steal focus. Clear the key once the first mount used it.
  useEffect(() => {
    if (returningAppKey) {
      patchModalState({ returnFocusAppKey: null })
    }
  }, [returningAppKey, patchModalState])

  const intentGroups = useMemo(
    () => (showIntents ? groupAppsByIntent(visibleApps) : []),
    [showIntents, visibleApps],
  )

  // Search results and expanded cards change the content height. Fixing the
  // first measured height keeps the modal from resizing as the user types.
  const contentRef = useRef<HTMLDivElement>(null)
  const minBodyHeight = modalState.appListBodyHeight
  const hasExpandedIntent = modalState.expandedIntentKey !== null
  useLayoutEffect(() => {
    if (
      showIntents &&
      minBodyHeight === null &&
      !hasExpandedIntent &&
      contentRef.current
    ) {
      patchModalState({
        appListBodyHeight:
          contentRef.current.offsetHeight + BODY_PADDING_BOTTOM_PX,
      })
    }
  }, [showIntents, minBodyHeight, hasExpandedIntent, patchModalState])

  const renderApp = (app: IApp, variant: 'card' | 'list' = 'card') => {
    // For toolbox app specifically, show all the toolbox actions
    if (app.key === TOOLBOX_APP_KEY) {
      return toolboxActionsToDisplay.map((action) => (
        <ToolboxEvent
          key={action.key}
          action={action}
          onSelectAppEvent={() => {
            patchModalState({ pickSource })
            onSelectAppEvent(app, action, pickSource)
          }}
          isDisabled={appSelectableMap?.[action.key]?.isSelectable === false}
          disabledReason={appSelectableMap?.[action.key]?.disabledReason}
          searchQuery={searchQuery}
          variant={variant}
        />
      ))
    }

    const triggersOrActions = isTrigger
      ? app.triggers
      : getSelectableActions(app, getFlagValue)

    if (!triggersOrActions?.length) {
      return null
    }

    return (
      <AppRow
        key={app.key}
        app={app}
        triggersOrActions={triggersOrActions}
        isDisabled={appSelectableMap?.[app.key]?.isSelectable === false}
        searchQuery={searchQuery}
        autoFocus={app.key === returningAppKey}
        variant={variant}
        onSelect={handleSelectOption}
      />
    )
  }

  return (
    <>
      <ModalHeader pt={0} pb={4}>
        <Flex
          gap={4}
          flexDir="column"
          alignItems="flex-start"
          w={isTrigger ? '90%' : '100%'}
        >
          <Text textStyle="h3-semibold" fontWeight="bold">
            {isTrigger
              ? isTriggerFirstPipe
                ? 'Choose how your workflow starts'
                : 'Choose how you want your workflow to start'
              : 'What happens next?'}
          </Text>

          {/* Search bar only appears for actions until we have many more triggers */}
          {!isTrigger && (
            <InputGroup>
              <InputLeftElement pointerEvents="none">
                <Icon as={BiSearch} color="base.content.medium" />
              </InputLeftElement>
              <Input
                placeholder='Search actions or apps, e.g. "send email"'
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                _focus={{
                  borderColor: 'primary.500',
                  boxShadow: '0 0 0 1px var(--chakra-colors-primary-500)',
                }}
                autoFocus={!returningAppKey}
              />
              <InputRightElement>
                {searchQuery && (
                  <Icon
                    as={BiSolidXCircle}
                    cursor="pointer"
                    opacity={0.6}
                    _hover={{ opacity: 1 }}
                    onClick={() => setSearchQuery('')}
                  />
                )}
              </InputRightElement>
            </InputGroup>
          )}
        </Flex>
      </ModalHeader>
      <ModalCloseButton mt={2} size="xs" colorScheme="secondary" />

      {/* Returns first level modal view of apps: if an app only has one trigger or action,
       * it will be shown as a single item. Else, it will be shown as an expandable item
       * to the next page */}
      <ModalBody
        pt={0}
        pb={4}
        // Capped so a short window scrolls instead of clipping the modal.
        h={
          minBodyHeight
            ? `min(${minBodyHeight}px, calc(92vh - 176px))`
            : undefined
        }
        flex={minBodyHeight ? 'none' : undefined}
        // Fades rows out at the bottom edge instead of cutting them off.
        sx={{
          maskImage:
            'linear-gradient(to bottom, black calc(100% - 16px), transparent)',
        }}
      >
        <Box ref={contentRef}>
          <Flex flexDir="column" gap={3}>
            {visibleApps.length === 0 ? (
              <SearchEmptyState
                title="No steps found"
                subtitle={
                  <>
                    {searchQuery ? 'Try another keyword, or ' : 'You can '}
                    <Link
                      href={URLS.FEEDBACK_FORM_LINK}
                      isExternal
                      onClick={() =>
                        posthog.capture(
                          'flow_editor:add_step_request_clicked',
                          {
                            from: 'empty_state',
                          },
                        )
                      }
                      color="base.content.medium"
                      // Doubled `&` outranks the global Text theme's pink `a` color.
                      sx={{
                        '&&, &&:visited, &&:focus': {
                          color: 'base.content.medium',
                        },
                        '&&:hover': { color: 'base.content.default' },
                      }}
                      textDecoration="underline"
                      textDecorationColor="base.divider.strong"
                      textUnderlineOffset="3px"
                    >
                      request a new step
                    </Link>
                    .
                  </>
                }
              />
            ) : showIntents ? (
              intentGroups.map(({ intent, apps: intentApps }) => (
                <IntentCard
                  key={intent.key}
                  intent={intent}
                  apps={intentApps}
                  isOpen={modalState.expandedIntentKey === intent.key}
                  onToggle={() => {
                    const expanded = modalState.expandedIntentKey !== intent.key
                    patchModalState({
                      expandedIntentKey: expanded ? intent.key : null,
                    })
                    posthog.capture('flow_editor:add_step_card_toggled', {
                      category: intent.key,
                      expanded,
                    })
                  }}
                  toolboxIcon={toolboxIcon}
                >
                  {intentApps.map((app) => renderApp(app, 'list'))}
                </IntentCard>
              ))
            ) : (
              visibleApps.map((app) => renderApp(app))
            )}
          </Flex>
          {visibleApps.length > 0 && <FeedbackFooter inline />}
        </Box>
      </ModalBody>
    </>
  )
}
