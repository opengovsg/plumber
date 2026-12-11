import { Flex, Text } from '@chakra-ui/react'
import { IconButton, Input, useIsMobile } from '@opengovsg/design-system-react'
import type { KeyboardEvent } from 'react'
import { useRef, useState } from 'react'
import { FaCheck, FaTimes } from 'react-icons/fa'
import { MdModeEdit } from 'react-icons/md'

interface EditableInputProps {
  value: string
  onSave: (value: string) => Promise<void>
  readOnly?: boolean
  maxLength?: number
  maxWidth?: string | string[]
  editModeWrapper?: (children: React.ReactNode) => React.ReactNode
  readOnlyWrapper?: (children: React.ReactNode) => React.ReactNode
  componentWrapper?: (children: React.ReactNode) => React.ReactNode
  allowEmpty?: boolean
  placeholder?: string
  fontWeight?: number | string
  fontSize?: string
}

export default function EditableInput({
  value: initialValue,
  onSave,
  readOnly = false,
  maxLength = 64,
  maxWidth = ['100%', '300px', '400px', '500px'],
  editModeWrapper,
  readOnlyWrapper,
  componentWrapper,
  placeholder,
  allowEmpty = false,
  fontWeight,
  fontSize,
}: EditableInputProps) {
  const isMobile = useIsMobile()

  const [isEditing, setIsEditing] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  // A ref, because two quick Enter presses can both run before isUpdating re-renders.
  const isSavingRef = useRef(false)
  const [isHovered, setIsHovered] = useState(false)
  const [inputValue, setInputValue] = useState(initialValue)

  const resetField = () => {
    setIsEditing(false)
    setInputValue(initialValue)
  }

  // The read-only row unmounts while editing, so its mouseleave never fires.
  // Reset here to stop the tooltip reappearing after save.
  const startEditing = () => {
    setIsHovered(false)
    setInputValue(initialValue)
    setIsEditing(true)
  }

  const handleSave = async () => {
    if (isSavingRef.current) {
      return
    }

    const trimmedValue = inputValue.trim()

    if (
      !allowEmpty &&
      (!trimmedValue.length || trimmedValue.length > maxLength)
    ) {
      resetField()
    } else {
      isSavingRef.current = true
      setIsUpdating(true)

      try {
        await onSave(trimmedValue)
        setIsEditing(false)
      } catch {
        // Stay in edit mode so the user can retry with the typed value.
      } finally {
        isSavingRef.current = false
        setIsUpdating(false)
      }
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isSavingRef.current) {
      return
    }

    if (e.key === 'Enter') {
      handleSave()
    }

    if (e.key === 'Escape') {
      resetField()
    }
  }

  const editModeContent = (
    <Flex width="100%">
      <Input
        autoFocus
        w={maxWidth}
        maxLength={maxLength}
        variant="flushed"
        fontWeight={fontWeight}
        fontSize={fontSize}
        value={inputValue}
        onKeyDown={handleKeyDown}
        onChange={(e) => setInputValue(e.target.value)}
        placeholder={placeholder}
      />
      <IconButton
        ml={3}
        icon={<FaCheck size={14} />}
        aria-label="Save"
        isLoading={isUpdating}
        onClick={handleSave}
        variant="clear"
        size="xs"
      />
      <IconButton
        icon={<FaTimes size={14} />}
        aria-label="Cancel"
        isDisabled={isUpdating}
        onClick={() => resetField()}
        size="xs"
        variant="clear"
        colorScheme="secondary"
      />
    </Flex>
  )

  const readOnlyContent = (
    <Flex
      alignItems="center"
      gap={0}
      onClick={() => {
        if (!readOnly) {
          startEditing()
        }
      }}
      whiteSpace="nowrap"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <Text
        textOverflow="ellipsis"
        overflow="hidden"
        maxW={maxWidth}
        width="auto"
        fontWeight={fontWeight}
        fontSize={fontSize}
      >
        {initialValue}
      </Text>
      {!readOnly && (
        <IconButton
          onClick={() => {
            startEditing()
          }}
          icon={<MdModeEdit size={18} />}
          aria-label="Edit"
          size="xs"
          variant="clear"
          colorScheme="secondary"
          // State-driven instead of _groupHover, so the icon stays hidden
          // under the cursor after saving until the mouse re-enters the row.
          // Opacity keeps it in the tab order for keyboard users.
          opacity={isMobile || isHovered ? 1 : 0}
          _focusVisible={{ opacity: 1 }}
          _hover={{ bg: 'interaction.muted.neutral.hover' }}
          _active={{ bg: 'interaction.muted.neutral.active' }}
        />
      )}
    </Flex>
  )

  const wrappedEditModeContent = editModeWrapper
    ? editModeWrapper(editModeContent)
    : editModeContent

  const wrappedReadOnlyContent = readOnlyWrapper
    ? readOnlyWrapper(readOnlyContent)
    : readOnlyContent

  const wrappedChildren = componentWrapper
    ? componentWrapper(
        isEditing ? wrappedEditModeContent : wrappedReadOnlyContent,
      )
    : isEditing
      ? wrappedEditModeContent
      : wrappedReadOnlyContent

  return (
    <Flex
      alignItems="center"
      gap={3}
      cursor={readOnly ? 'default' : 'pointer'}
      role="group"
      width="100%"
    >
      {wrappedChildren}
    </Flex>
  )
}

// example of wrapper
// <EditableInput
//   value="Some text"
//   onSave={async (newValue) => {
//     // Handle saving the new value
//   }}
//   readOnly={false}
//   maxLength={64}
//   width="500px"
//   readOnlyWrapper={(children) => <CustomWrapper>{children}</CustomWrapper>}
// />
