import { Collapse, Flex, Text } from '@chakra-ui/react'
import { memo, useState } from 'react'

import VariablesList from '@/components/VariablesList'
import type { StepWithVariables, Variable } from '@/helpers/variables'

import SuggestionsWrapper from '../SuggestionsWrapper'
import VariablesExplainer from './VariablesExplainer'

interface SuggestionsProps {
  data: StepWithVariables[]
  onSuggestionClick: (variable: Variable) => void
  noVariablesMessage?: string
  supportTableDisplay?: boolean
}

const Suggestions = (props: SuggestionsProps) => {
  const {
    data,
    onSuggestionClick = () => null,
    noVariablesMessage,
    supportTableDisplay,
  } = props

  const [current, setCurrent] = useState<number>(0)

  const isEmpty = data.reduce(
    (acc, step) => acc && step.output.length === 0,
    true,
  )

  if (isEmpty) {
    return (
      <Text p={4} textStyle="body-1" color="base.content.medium">
        {noVariablesMessage ??
          'No variables available - complete earlier steps to use them here'}
      </Text>
    )
  }

  const topBar = (
    <Flex
      px={4}
      py={3}
      alignItems="center"
      gap={2}
      borderBottom="1px solid"
      borderColor="base.divider.medium"
    >
      <Text textStyle="subhead-1" color="base.content.strong">
        Use variables from earlier steps{' '}
        <Text as="span" textStyle="body-2" color="base.content.medium">
          (optional)
        </Text>
      </Text>
      <VariablesExplainer />
    </Flex>
  )

  return (
    <SuggestionsWrapper
      suggestionType="variables"
      topBar={topBar}
      leftPanelData={data}
      currentTab={current}
      onTabChange={setCurrent}
      rightPanel={data.map((option, index) => (
        <Collapse
          key={`primary-suggestion-${option.name}-variables`}
          in={current === index}
          unmountOnExit
        >
          <VariablesList
            variables={option.output ?? []}
            onClick={onSuggestionClick}
            supportTableDisplay={supportTableDisplay}
          />
        </Collapse>
      ))}
    />
  )
}

export default memo(Suggestions)
