import {
  Box,
  FormControl,
  Tab,
  TabList,
  type TabProps,
  Tabs,
  Tooltip,
} from '@chakra-ui/react'
import { FormLabel, Infobox } from '@opengovsg/design-system-react'
import type { IFieldTabs } from '@plumber/types'
import { useContext } from 'react'
import { Controller, useFormContext } from 'react-hook-form'

import { EditorContext } from '@/contexts/Editor'
import { LaunchDarklyContext } from '@/contexts/LaunchDarkly'
import { captureFlowEvent } from '@/helpers/capture-flow-event'
import { getDefaultTabValue } from '@/helpers/editor'
import { getPausedTabNotice } from '@/helpers/postman-send-mode'

interface TabbedInputProps {
  // Full react-hook-form path of the tab parameter, not of the input itself.
  name: string
  label?: string
  required?: boolean
  tooltipText?: string
  tabs: IFieldTabs
  // Field-level read-only state, combined with the editor-wide one.
  readOnly?: boolean
  stepId?: string
  children: React.ReactNode
}

// Segmented pill: grey track, white selected pill, dark text throughout.
const tabStyle: TabProps = {
  _selected: {
    color: 'base.content.strong',
    bg: 'white',
    boxShadow: 'sm',
  },
  _hover: {
    color: 'base.content.strong',
  },
  color: 'base.content.default',
  bg: 'transparent',
  letterSpacing: '0',
  fontWeight: 'normal',
  textTransform: 'none',
  borderRadius: 'full',
  border: 'none',
  px: 4,
  py: 1,
  textStyle: 'body-2',
  whiteSpace: 'nowrap',
}

/**
 * Wraps a text input with a pill toggle describing how the input will be used.
 *
 * Owns the label and description so the inner input renders neither. The
 * selected pill is stored under its own parameter key, which keeps the input's
 * stored value backwards compatible when a toggle is added to an existing field.
 */
export default function TabbedInput(props: TabbedInputProps) {
  const {
    name,
    label,
    required,
    tooltipText,
    tabs,
    readOnly: fieldReadOnly,
    stepId,
    children,
  } = props

  const { control } = useFormContext()
  const { readOnly: editorReadOnly } = useContext(EditorContext)
  const { getFlagValue } = useContext(LaunchDarklyContext)
  const readOnly = editorReadOnly || fieldReadOnly
  const defaultValue = getDefaultTabValue(tabs, getFlagValue)

  return (
    <Controller
      name={name}
      control={control}
      defaultValue={defaultValue}
      render={({ field: { onChange, value } }) => {
        // withDefaultParameters normalises the form value before the editor
        // mounts, so the fallbacks only guard against a bare Controller.
        const valueIndex = tabs.options.findIndex(
          (option) => option.value === value,
        )

        const defaultIndex = tabs.options.findIndex(
          (option) => option.value === defaultValue,
        )

        const selectedIndex =
          valueIndex >= 0 ? valueIndex : Math.max(defaultIndex, 0)

        const selected = tabs.options[selectedIndex]

        // A step saved on a paused option keeps it, so it shows why it sends differently.
        const pausedNotice = getPausedTabNotice(
          tabs.key,
          selected.value,
          getFlagValue,
        )

        return (
          <FormControl>
            {label && (
              <FormLabel isRequired={required} tooltipText={tooltipText} mb={2}>
                {label}
              </FormLabel>
            )}

            <Tabs
              variant="unstyled"
              index={selectedIndex}
              onChange={(index) => {
                if (readOnly) {
                  return
                }

                const next = tabs.options[index].value

                // Unsaved pill changes, so flip-flopping before a save shows up.
                if (next !== value) {
                  captureFlowEvent({
                    name: 'flow_editor:field_tab_changed',
                    properties: {
                      tab_key: tabs.key,
                      from: value,
                      to: next,
                      step_id: stepId,
                    },
                  })
                }

                onChange(next)
              }}
              bg="base.divider.medium"
              p={1}
              borderRadius="full"
              w="fit-content"
              maxW="100%"
              mb={2}
            >
              <TabList gap={1} overflowX="auto">
                {tabs.options.map((option) => {
                  const optionPausedNotice = getPausedTabNotice(
                    tabs.key,
                    option.value,
                    getFlagValue,
                  )

                  return (
                    <Tooltip
                      key={option.value}
                      label={optionPausedNotice}
                      isDisabled={!optionPausedNotice}
                      hasArrow
                      // A disabled tab fires no mouse events, so the wrapper takes the hover.
                      shouldWrapChildren
                    >
                      <Tab
                        // Lets PostHog heatmaps and rage-click filters target a pill.
                        data-attr={`tab-${tabs.key}-${option.value}`}
                        isDisabled={!!optionPausedNotice}
                        {...tabStyle}
                      >
                        {option.label}
                      </Tab>
                    </Tooltip>
                  )
                })}
              </TabList>
            </Tabs>

            {pausedNotice ? (
              <Infobox variant="warning" textStyle="body-2">
                {pausedNotice}
              </Infobox>
            ) : (
              selected.description && (
                <FormLabel.Description whiteSpace="pre-wrap">
                  {selected.description}
                </FormLabel.Description>
              )
            )}

            <Box mt={2}>{children}</Box>
          </FormControl>
        )
      }}
    />
  )
}
