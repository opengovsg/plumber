import {
  Box,
  Collapse,
  Popover as ChakraPopover,
  PopoverContent,
  PopoverTrigger,
  Text,
} from '@chakra-ui/react'
import { useContext, useLayoutEffect, useMemo, useRef } from 'react'

import FileUpload from '@/components/FileUpload'
import PrimarySpinner from '@/components/PrimarySpinner'
import SuggestionsWrapper from '@/components/SuggestionsWrapper'
import { EditorContext } from '@/contexts/Editor'
import type { StepWithVariables, Variable } from '@/helpers/variables'
import { POPOVER_MOTION_PROPS } from '@/theme/constants'

import {
  boxStyles,
  divWrapperStyles,
  noVariablesTextStyles,
  tagListStyles,
} from '../style'
import type { AttachmentConfigInput } from '../utils'
import Checkbox from './Checkbox'
import type { CheckboxVariable } from './Checkbox'
import TagList from './TagList'

interface SuggestionsProps {
  allOptions: (CheckboxVariable | AttachmentConfigInput)[]
  currentTab: number
  isSuggestionsOpen: boolean
  isUploading: boolean
  loading: boolean
  suggestions: StepWithVariables[]
  values: string[]
  closeSuggestions: () => void
  onDelete: (e: React.MouseEvent, file: Variable) => void
  onSuggestionClick: (variable: Variable, checked: boolean) => void
  openSuggestions: () => void
  processFile: (file: File) => void
  setCurrentTab: (tab: number) => void
}

export default function Suggestions(props: SuggestionsProps) {
  const {
    allOptions,
    currentTab,
    isSuggestionsOpen,
    isUploading,
    loading,
    suggestions,
    values,
    closeSuggestions,
    onDelete,
    onSuggestionClick,
    openSuggestions,
    processFile,
    setCurrentTab,
  } = props

  const { readOnly } = useContext(EditorContext)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const scrollPositionRef = useRef<number>(0)

  // Preserve scroll position across re-renders
  useLayoutEffect(() => {
    const container = scrollContainerRef.current

    if (container && scrollPositionRef.current > 0) {
      container.scrollTop = scrollPositionRef.current
    }
  })

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    scrollPositionRef.current = e.currentTarget.scrollTop
  }

  const SuggestionsRightPanel = ({ values }: { values: string[] }) => {
    if (suggestions.length === 0) {
      return <Text {...noVariablesTextStyles}>No attachments available</Text>
    }

    return (
      <Box
        ref={scrollContainerRef}
        maxH={64}
        overflowY="auto"
        onScroll={handleScroll}
      >
        {suggestions.map((option: StepWithVariables, index: number) => {
          const { addNew, output } = option

          return (
            (!!output?.length || addNew) && (
              <Collapse
                key={`primary-attachment-${option.name}`}
                in={currentTab === index}
                unmountOnExit
              >
                {addNew && (
                  <FileUpload
                    accept="*/*"
                    buttonType="textButton"
                    disabled={isUploading || readOnly}
                    loading={isUploading}
                    processFile={processFile}
                  />
                )}
                <Box data-test="attachment-group">
                  {output?.map((variable) => {
                    const { name } = variable

                    return (
                      <Checkbox
                        key={name}
                        variable={{
                          ...variable,
                          source: option.name,
                        }}
                        allowDelete={addNew && !readOnly}
                        isChecked={
                          values.includes(name) ||
                          values.includes(`{{${name}}}`)
                        }
                        onClick={(variable, checked) => {
                          if (!readOnly) {
                            onSuggestionClick(variable, checked)
                          }
                        }}
                        onDelete={onDelete}
                      />
                    )
                  })}
                </Box>
              </Collapse>
            )
          )
        })}
      </Box>
    )
  }

  const tags = useMemo(
    () =>
      allOptions.filter(
        (option) =>
          values.includes(option.name) || values.includes(`{{${option.name}}}`),
      ),
    [allOptions, values],
  )

  return (
    <ChakraPopover
      autoFocus={readOnly ? true : false}
      gutter={0}
      matchWidth={true}
      isLazy
      lazyBehavior="unmount"
      closeOnBlur={false}
      isOpen={isSuggestionsOpen}
      onClose={closeSuggestions}
    >
      <div style={divWrapperStyles} onClick={openSuggestions}>
        <PopoverTrigger>
          <Box sx={boxStyles} onClick={openSuggestions}>
            <Box {...tagListStyles}>
              <TagList
                onClick={(option) => {
                  if (!readOnly) {
                    onSuggestionClick(option, false)
                  }
                }}
                tags={tags}
              />
            </Box>
            <PopoverContent
              w="100%"
              cursor="default"
              motionProps={POPOVER_MOTION_PROPS}
            >
              {loading ? (
                <PrimarySpinner margin="auto" fontSize="4xl" p="5" />
              ) : (
                <SuggestionsWrapper
                  suggestionType="attachments"
                  leftPanelData={suggestions}
                  currentTab={currentTab}
                  onTabChange={setCurrentTab}
                  rightPanel={<SuggestionsRightPanel values={values} />}
                />
              )}
            </PopoverContent>
          </Box>
        </PopoverTrigger>
      </div>
    </ChakraPopover>
  )
}
