import { Flex } from '@chakra-ui/react'
import { useContext } from 'react'

import { EditorContext } from '@/contexts/Editor'
import type { EditorStep } from '@/graphql/editor-flow'
import { getFlowStepHeaderWidth } from '@/helpers/editor'

import { MIN_FLOW_STEP_WIDTH } from '../Editor/constants'
import ForEach from './Content/ForEach'

interface FlowStepGroupProps {
  groupedSteps: EditorStep[][]
}

export default function FlowStepGroup(props: FlowStepGroupProps) {
  const { groupedSteps } = props
  const { isDrawerOpen, isMobile } = useContext(EditorContext)

  return (
    <Flex
      w="100%"
      alignItems="center"
      justifyContent={isDrawerOpen ? 'flex-start' : 'center'}
    >
      <Flex
        display={isMobile ? 'block' : 'flex'}
        w={getFlowStepHeaderWidth(isDrawerOpen, isMobile)}
        minW={MIN_FLOW_STEP_WIDTH}
      >
        <ForEach groupedSteps={groupedSteps} />
      </Flex>
    </Flex>
  )
}
