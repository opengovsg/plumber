import { Tag, TagCloseButton, TagLabel, Tooltip } from '@chakra-ui/react'
import { useContext } from 'react'

import { EditorContext } from '@/contexts/Editor'

export interface TagOption {
  name: string
  value: unknown
  displayedValue?: string
  label?: string
  source?: string
  uploaded?: boolean
}

interface TagsProps {
  tags: TagOption[]
  onClick: (option: TagOption) => void
}

const TagList = (props: TagsProps) => {
  const { onClick, tags } = props
  const { readOnly } = useContext(EditorContext)

  const getLabel = (option: TagOption, tooltip?: boolean) => {
    const { displayedValue, label, source, uploaded } = option

    if (tooltip) {
      return uploaded ? displayedValue : label
    }

    return uploaded ? `[Uploaded] ${displayedValue}` : `[${source}] ${label}`
  }

  if (tags.length === 0) {
    return <></>
  }

  return (
    <>
      {tags?.map((tag, index) => {
        const { label, value } = tag

        return (
          <Tag
            key={`${index}-${label}-${value}`}
            size="md"
            colorScheme="primary"
            borderRadius="md"
            ml="1"
            minW="40px"
            maxW="200px"
            flex="0 1 auto"
            h="100%"
          >
            <Tooltip hasArrow label={getLabel(tag, true)}>
              <TagLabel isTruncated flex="1 1 auto" minW="0">
                {getLabel(tag)}
              </TagLabel>
            </Tooltip>
            <TagCloseButton
              onClick={() => !readOnly && onClick(tag)}
              isDisabled={readOnly}
            />
          </Tag>
        )
      })}
    </>
  )
}

export default TagList
