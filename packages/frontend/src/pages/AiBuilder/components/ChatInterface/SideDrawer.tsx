import { Box, CloseButton, Flex, Icon } from '@chakra-ui/react'
import { useIsMobile } from '@opengovsg/design-system-react'
import { useEffect, useRef } from 'react'
import { BiSolidCheckCircle } from 'react-icons/bi'

import { useAiBuilderContext } from '../../AiBuilderContext'
import { getWorkflowKey, getWorkflowStatus } from '../../workflows'
import StepsPreview from '../StepsPreview'

interface SideDrawerProps {
  isOpen: boolean
  onClose: () => void
}

export default function SideDrawer({ isOpen, onClose }: SideDrawerProps) {
  const isMobile = useIsMobile()
  const { workflows, output, selectWorkflow } = useAiBuilderContext()
  const activeKey = output ? getWorkflowKey(output) : null
  const selectedChipRef = useRef<HTMLButtonElement | null>(null)

  // Keeps the selected chip visible when the control scrolls.
  useEffect(() => {
    selectedChipRef.current?.scrollIntoView?.({
      inline: 'nearest',
      block: 'nearest',
    })
  }, [activeKey])

  return (
    <Box
      position="absolute"
      right={0}
      top={0}
      w={isMobile ? '100%' : '50%'}
      h="100%"
      borderLeft={isMobile ? 'none' : '1px'}
      borderColor="gray.200"
      transform={isOpen ? 'translateX(0)' : 'translateX(100%)'}
      transition="transform 0.3s ease-in-out"
      zIndex={10}
      pointerEvents={isOpen ? 'auto' : 'none'}
      visibility={isOpen ? 'visible' : 'hidden'}
      sx={{
        backgroundImage: 'radial-gradient(#f5f5f5 2px, white 2px)',
        backgroundSize: '30px 30px',
      }}
    >
      <Flex h="100%" flexDir="column" w="full" py={0}>
        {isMobile && (
          <Flex
            px={4}
            borderBottom="1px solid"
            borderColor="base.divider.medium"
            py={2}
            bg="white"
          >
            <CloseButton size="sm" onClick={onClose} />
          </Flex>
        )}

        {workflows.length > 1 && (
          <Flex
            align="center"
            justify="center"
            flexShrink={0}
            pt={4}
            px={isMobile ? 4 : 6}
          >
            <Flex
              role="tablist"
              aria-label="Workflows"
              gap={1}
              p={1}
              borderRadius="full"
              bg="interaction.sub-subtle.default"
              maxW="100%"
              overflowX="auto"
            >
              {workflows.map((workflow, index) => {
                const key = getWorkflowKey(workflow)
                const isSelected = key === activeKey
                const status = getWorkflowStatus(workflow)

                return (
                  <Flex
                    key={key}
                    ref={isSelected ? selectedChipRef : undefined}
                    as="button"
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    align="center"
                    justify="center"
                    gap={2}
                    h={8}
                    minW="112px"
                    px={3}
                    borderRadius="full"
                    flexShrink={0}
                    textStyle="subhead-2"
                    whiteSpace="nowrap"
                    bg={isSelected ? 'white' : 'transparent'}
                    boxShadow={
                      isSelected ? '0 1px 2px rgba(44, 46, 52, 0.12)' : 'none'
                    }
                    color={
                      isSelected ? 'base.content.strong' : 'base.content.medium'
                    }
                    layerStyle="focusRing.default"
                    onClick={() => selectWorkflow(key)}
                  >
                    {status === 'complete' && (
                      <Icon
                        as={BiSolidCheckCircle}
                        boxSize={4}
                        color="interaction.success.default"
                      />
                    )}
                    {`Workflow ${index + 1}`}
                  </Flex>
                )
              })}
            </Flex>
          </Flex>
        )}

        {/* Content */}
        <Box
          flex={1}
          overflowY="auto"
          py={isMobile ? 4 : 6}
          px={isMobile ? 4 : 0}
        >
          {isOpen && <StepsPreview />}
        </Box>
      </Flex>
    </Box>
  )
}
