import { Box, Divider, Flex, Text } from '@chakra-ui/react'

import AppLogoTile from '@/components/FlowStepConfigurationModal/ChooseAppAndEvent/AppLogoTile'
import { SUGGESTION_VARIABLE_ITEM_HEIGHT } from '@/components/VariablesList'
import { StepWithVariables } from '@/helpers/variables'

interface SuggestionsWrapperProps {
  suggestionType: 'attachments' | 'variables'
  leftPanelData: StepWithVariables[]
  rightPanel: React.ReactNode
  currentTab: number
  onTabChange: (index: number) => void
  // Rendered above both panels. Replaces the column headers.
  topBar?: React.ReactNode
}

const HEADERS = {
  variables: {
    left: 'Use data from...',
    right: 'Choose data',
  },
  attachments: {
    left: 'Use attachments from...',
    right: 'Choose attachments',
  },
}

const PanelHeader = ({ children }: { children: string }) => {
  return (
    <Text
      pt={4}
      px={4}
      pb={2}
      textStyle="subhead-1"
      color="base.content.medium"
    >
      {children}
    </Text>
  )
}

export default function SuggestionsWrapper(props: SuggestionsWrapperProps) {
  const {
    suggestionType = 'variables',
    leftPanelData,
    rightPanel,
    currentTab,
    onTabChange,
    topBar,
  } = props

  const headers = HEADERS[suggestionType]

  return (
    <Box w="100%" boxShadow="sm">
      {topBar}
      <Flex w="100%">
        {/* Left Panel --> Step Selector */}
        <Box flexGrow={1} w="45%">
          {!topBar && (
            <>
              <PanelHeader>{headers.left}</PanelHeader>
              <Divider borderColor="base.divider.medium" />
            </>
          )}
          <Box h={64} overflowY="auto">
            {leftPanelData.map((option, index) => (
              <Flex
                key={`primary-suggestion-${option.name}`}
                alignItems="center"
                gap={2}
                pl={4}
                pr={3}
                h={`${SUGGESTION_VARIABLE_ITEM_HEIGHT}px`}
                bg={
                  !!option.output?.length && currentTab === index
                    ? 'secondary.50'
                    : undefined
                }
                onClick={() => onTabChange(index)}
                _hover={{
                  backgroundColor: 'secondary.50',
                  cursor: 'pointer',
                }}
              >
                <AppLogoTile src={option.iconUrl} size="compact" />
                <Text
                  textStyle="subhead-1"
                  color="base.content.strong"
                  textOverflow="ellipsis"
                  overflow="hidden"
                  whiteSpace="nowrap"
                  minW={0}
                >
                  {option.displayName ?? option.name}
                </Text>
              </Flex>
            ))}
          </Box>
        </Box>
        <Box>
          <Divider orientation="vertical" borderColor="base.divider.medium" />
        </Box>

        {/* Right Panel --> Data Selector */}
        <Box flexGrow={1} w="55%">
          {!topBar && (
            <>
              <PanelHeader>{headers.right}</PanelHeader>
              <Divider borderColor="base.divider.medium" />
            </>
          )}
          {rightPanel}
        </Box>
      </Flex>
    </Box>
  )
}
