import { Button, Flex } from '@chakra-ui/react'

import { useAiBuilderContext } from '@/pages/AiBuilder/AiBuilderContext'

export default function PreviewWorkflowButton() {
  const { setIsDrawerOpen } = useAiBuilderContext()

  return (
    <Flex gap={1} alignItems="center" bottom={4} right={4} zIndex={5}>
      <Button size="md" width="full" onClick={() => setIsDrawerOpen(true)}>
        Preview workflow
      </Button>
    </Flex>
  )
}
