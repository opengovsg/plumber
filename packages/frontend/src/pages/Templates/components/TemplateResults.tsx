import type { GridProps } from '@chakra-ui/react'
import { Flex, Grid, Text } from '@chakra-ui/react'
import type { ITemplate } from '@plumber/types'

import SearchEmptyState from '@/components/SearchEmptyState'

import TemplateTile from './TemplateTile'
import TemplateTileSkeleton from './TemplateTileSkeleton'

interface TemplateResultsProps {
  templates: ITemplate[]
  isLoading: boolean
  skeletonCount: number
  isSearching: boolean
  searchError: Error | null
  onSelectTemplate: (template: ITemplate) => void
  gap: GridProps['gap']
}

export default function TemplateResults(props: TemplateResultsProps) {
  const {
    templates,
    isLoading,
    skeletonCount,
    isSearching,
    searchError,
    onSelectTemplate,
    gap,
  } = props

  return (
    <Flex flexDir="column" rowGap={8}>
      {isSearching &&
        !isLoading &&
        templates.length === 0 &&
        (searchError ? (
          <Text textStyle="body-1">
            Template search is unavailable. Try again later.
          </Text>
        ) : (
          <SearchEmptyState
            title="No templates found"
            subtitle="Try different keywords or check for typos."
          />
        ))}

      <Grid
        gridTemplateColumns={{
          base: '1fr',
          md: '1fr 1fr',
          lg: '1fr 1fr 1fr',
        }}
        gap={gap}
      >
        {isLoading
          ? Array.from({ length: skeletonCount }).map((_, index) => (
              <TemplateTileSkeleton key={index} />
            ))
          : templates.map((template) => (
              <TemplateTile
                key={template.id}
                template={template}
                onSelect={() => onSelectTemplate(template)}
              />
            ))}
      </Grid>
    </Flex>
  )
}
