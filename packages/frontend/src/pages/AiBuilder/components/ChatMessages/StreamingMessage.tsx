import { Box, Flex, Text } from '@chakra-ui/react'

import { type PipeNames, prepareAiText } from '@/pages/AiBuilder/helpers'
import { ChakraStreamdown } from '@/theme/components/Streamdown'

import Loader from './Loader'

interface StreamingMessageProps {
  currentResponse: string
  /** Stream is open but no text is arriving, e.g. a tool is running server-side. */
  showWorkingIndicator: boolean
  pipeNames?: PipeNames
}

export const WorkingIndicator = ({ label }: { label: string }) => (
  <Flex gap={2} w="full" alignItems="center" role="status">
    <Loader />
    <Text as="span" textStyle="subhead-2" fontWeight={400} color="gray.600">
      {label}
    </Text>
  </Flex>
)

const StreamingMessage = ({
  currentResponse,
  showWorkingIndicator,
  pipeNames,
}: StreamingMessageProps) => {
  if (currentResponse) {
    return (
      <Flex gap={3} w="full" align="start">
        <Box flex={1} px={2} py={2} color="gray.900">
          <ChakraStreamdown isAnimating={true}>
            {prepareAiText(currentResponse, pipeNames)}
          </ChakraStreamdown>
          {showWorkingIndicator && (
            <Box mt={2}>
              <WorkingIndicator label="Working…" />
            </Box>
          )}
        </Box>
      </Flex>
    )
  }

  return <WorkingIndicator label="Thinking…" />
}

export default StreamingMessage
