import {
  Box,
  Collapse,
  Flex,
  Icon,
  Text,
  useDisclosure,
} from '@chakra-ui/react'
import type { IApp } from '@plumber/types'
import { Children, Fragment, type ReactNode, useId } from 'react'
import { BiChevronDown } from 'react-icons/bi'

import { TOOLBOX_APP_KEY } from '@/helpers/toolbox'

import { getPreviewApps, type StepIntent } from '../helpers/step-intents'
import AppLogoTile from './AppLogoTile'
import { TOOLBOX_ACTION_TO_ICON_MAP } from './ToolboxEvent'

const MAX_PREVIEW_ICONS = 3

interface IntentCardProps {
  intent: StepIntent
  apps: IApp[]
  children: ReactNode
}

export default function IntentCard(props: IntentCardProps): JSX.Element {
  const { intent, apps, children } = props
  const { isOpen, onToggle } = useDisclosure()
  const panelId = useId()

  const uniqueLogoApps = getPreviewApps(apps)
  const previewApps = uniqueLogoApps.slice(0, MAX_PREVIEW_ICONS)
  const hiddenCount = uniqueLogoApps.length - previewApps.length

  return (
    <Box
      borderWidth="1px"
      borderColor="base.divider.medium"
      borderRadius="lg"
      overflow="hidden"
    >
      <Flex
        as="button"
        type="button"
        w="100%"
        p={4}
        gap={4}
        textAlign="left"
        alignItems="center"
        justifyContent="space-between"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={onToggle}
        bg={isOpen ? 'interaction.muted.neutral.hover' : undefined}
        _hover={{ bg: 'interaction.muted.neutral.hover' }}
        _active={{ bg: 'interaction.muted.neutral.active' }}
        _focus={{ outline: 'none', boxShadow: 'none' }}
        _focusVisible={{
          outline: 'none',
          boxShadow: 'inset 0 0 0 2px var(--chakra-colors-primary-500)',
        }}
      >
        <Flex flexDir="column" gap={1}>
          <Flex alignItems="center" gap={2}>
            <Text textStyle="subhead-1">{intent.title}</Text>
          </Flex>
          <Text textStyle="body-2" color="base.content.medium">
            {intent.description}
          </Text>
        </Flex>

        <Flex alignItems="center" gap={2} flexShrink={0}>
          {previewApps.map((app) => (
            <AppLogoTile
              key={app.key}
              src={app.iconUrl}
              // Toolbox has no logo of its own, so lead with its If-then icon.
              icon={
                app.key === TOOLBOX_APP_KEY
                  ? TOOLBOX_ACTION_TO_ICON_MAP.ifThen
                  : undefined
              }
              size="sm"
              hasBorder
            />
          ))}
          {hiddenCount > 0 && (
            <Flex
              boxSize="30px"
              alignItems="center"
              justifyContent="center"
              borderWidth="1px"
              borderColor="base.divider.medium"
              borderRadius="md"
              bg="base.divider.subtle"
            >
              <Text textStyle="caption-1">{`+${hiddenCount}`}</Text>
            </Flex>
          )}
          <Icon
            as={BiChevronDown}
            boxSize={5}
            color="base.content.medium"
            transition="transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)"
            transform={isOpen ? 'rotate(180deg)' : 'rotate(0deg)'}
          />
        </Flex>
      </Flex>

      <Collapse in={isOpen} animateOpacity unmountOnExit>
        <Flex
          id={panelId}
          flexDir="column"
          borderTopWidth="1px"
          borderColor="base.divider.medium"
        >
          {Children.toArray(children).map((child, index) => (
            <Fragment key={index}>
              {/* Stack dividers ignore horizontal margins, so draw our own. */}
              {index > 0 && (
                <Box
                  mx={4}
                  h="1px"
                  flexShrink={0}
                  bg="base.divider.subtle"
                  aria-hidden
                />
              )}
              {child}
            </Fragment>
          ))}
        </Flex>
      </Collapse>
    </Box>
  )
}
