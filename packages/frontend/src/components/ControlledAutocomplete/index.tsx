import type { As } from '@chakra-ui/react'
import { Badge, Box, Flex, FormControl, useDisclosure } from '@chakra-ui/react'
import {
  FormErrorMessage,
  FormLabel,
  Link,
} from '@opengovsg/design-system-react'
import type {
  IFieldDropdown,
  IFieldDropdownOption,
  TDataOutMetadatumType,
  TFieldDropdownOptionIcon,
} from '@plumber/types'
import { useCallback, useContext, useMemo } from 'react'
import { useController, useFormContext } from 'react-hook-form'
import { BiHash, BiListOl, BiText } from 'react-icons/bi'
import Markdown from 'react-markdown'

import type { ComboboxItem } from '@/components/SingleSelect'
import { SingleSelect } from '@/components/SingleSelect'
import { EditorContext } from '@/contexts/Editor'
import { StepExecutionsContext } from '@/contexts/StepExecutions'

import extractVariablesAsItems from '../MultiSelect/helpers/extract-variables-as-items'
import AddNewOptionModal, {
  INLINE_ADD_NEW_VALIDATE,
  useCreateNewOption,
} from './AddNewOptionModal'
import { putSuggestedFirst, SUGGESTED_BADGE_TEXT } from './suggested-option'

export interface ControlledAutocompleteProps {
  options: IFieldDropdownOption[]
  defaultValue?: string
  loading: boolean
  freeSolo?: boolean
  name: string
  label?: string
  showOptionValue?: boolean
  leadWithDescription?: boolean
  selectedLabelPrefix?: string
  description?: string
  onRefresh?: () => void
  required?: boolean
  placeholder?: string
  addNewOption?: IFieldDropdown['addNewOption']
  clickableLink?: IFieldDropdown['clickableLink']
  isSearchable?: boolean
  variableTypes?: TDataOutMetadatumType[]
  noOptionsMessage?: string
  suggestedValue?: IFieldDropdownOption['value']
}

const OPTION_ICONS: Record<TFieldDropdownOptionIcon, As> = {
  text: BiText,
  hash: BiHash,
  'list-ol': BiListOl,
}

const OptionBadge = ({
  colorScheme,
  children,
}: {
  colorScheme: 'primary' | 'secondary'
  children: string
}): React.ReactElement => (
  <Badge
    colorScheme={colorScheme}
    size="sm"
    variant="subtle"
    flexShrink={0}
    textTransform="none"
  >
    {children}
  </Badge>
)

const formComboboxOptions = (
  options: readonly IFieldDropdownOption[],
  showOptionValue?: boolean,
  leadWithDescription?: boolean,
  suggestedValue?: IFieldDropdownOption['value'],
) => {
  const result: ComboboxItem[] = []

  for (const option of putSuggestedFirst(options, suggestedValue)) {
    const isSuggested =
      suggestedValue !== undefined && option.value === suggestedValue

    const item = {
      value: option['value']?.toString(),
      // Display value if label does not exist
      label: option['label'] ?? (option.value?.toString() || ''),
      // Always hide value if description is availble.
      description:
        option['description'] ??
        (showOptionValue ? option['value'].toString() : ''),
      icon: option.icon ? OPTION_ICONS[option.icon] : undefined,
      badge:
        isSuggested || option.badge ? (
          <>
            {isSuggested ? (
              <OptionBadge colorScheme="primary">
                {SUGGESTED_BADGE_TEXT}
              </OptionBadge>
            ) : null}
            {option.badge ? (
              <OptionBadge colorScheme="secondary">{option.badge}</OptionBadge>
            ) : null}
          </>
        ) : undefined,
      badgeText:
        [isSuggested ? SUGGESTED_BADGE_TEXT : undefined, option.badge]
          .filter(Boolean)
          .join(' ') || undefined,
    } satisfies ComboboxItem

    result.push(
      leadWithDescription && item.description
        ? { ...item, label: item.description, description: item.label }
        : item,
    )
  }

  return result
}

const ControlledAutocomplete = (
  props: ControlledAutocompleteProps,
): React.ReactElement => {
  const { control, getValues } = useFormContext()

  const {
    name,
    label,
    defaultValue,
    description,
    options = [],
    showOptionValue,
    leadWithDescription,
    selectedLabelPrefix,
    freeSolo: rawFreeSolo,
    onRefresh,
    loading,
    required,
    placeholder,
    addNewOption,
    clickableLink,
    isSearchable,
    variableTypes = null,
    noOptionsMessage,
    suggestedValue,
  } = props

  const { allApps, readOnly, flowId } = useContext(EditorContext)
  const { priorExecutionSteps } = useContext(StepExecutionsContext)

  /**
   * allow extraction of specific variables to a dropdown, e.g., files from FormSG
   */
  const items = useMemo(() => {
    if (variableTypes) {
      return extractVariablesAsItems(
        priorExecutionSteps,
        variableTypes,
        allApps,
      )
    }

    return formComboboxOptions(
      options,
      showOptionValue,
      leadWithDescription,
      suggestedValue,
    )
  }, [
    variableTypes,
    options,
    showOptionValue,
    leadWithDescription,
    suggestedValue,
    priorExecutionSteps,
    allApps,
  ])

  // Do not support freeSolo if there are numerical options. Since no use case
  // for it yet and it makes things more complex.
  const freeSolo = useMemo(() => {
    if (
      options.length &&
      options.every((option) => typeof option.value !== 'string') &&
      !readOnly
    ) {
      return false
    }

    return rawFreeSolo
  }, [options, rawFreeSolo, readOnly])

  /**
   * useController is used here instead of the Controller component
   * so that we could call the onChange handler
   */
  const {
    field: { value: fieldValue, onChange: fieldOnChange, ref },
    fieldState: { isTouched, error },
  } = useController({
    name,
    control,
    rules: { required },
    // fixme: this default value is not working as expected
    defaultValue: defaultValue ?? '',
  })

  const isError = Boolean(isTouched && error)

  // Control add new option modal
  const {
    onClose: onNewOptionModalClose,
    onOpen: onNewOptionModalOpen,
    isOpen: isNewOptionModalOpen,
  } = useDisclosure()

  const { createNewOption, isCreatingNewOption } =
    useCreateNewOption(fieldOnChange)

  const onNewOptionModalSubmit = useCallback(
    (inputValue: string) => {
      onNewOptionModalClose()
      createNewOption({
        inputValue,
        addNewId: addNewOption?.id,
        parameters: getValues('parameters'),
        flowId,
      })
    },
    [
      addNewOption?.id,
      createNewOption,
      getValues,
      onNewOptionModalClose,
      flowId,
    ],
  )

  const onNewOptionInlineSelected = useCallback(
    (inputValue: string) => {
      createNewOption({
        inputValue,
        addNewId: addNewOption?.id,
        parameters: getValues('parameters'),
      })
    },
    [createNewOption, getValues, addNewOption?.id],
  )

  return (
    <FormControl isInvalid={isError}>
      {label && (
        // The link sits flush right on the label row.
        <Flex
          alignItems="center"
          justifyContent="space-between"
          gap={3}
          mb={clickableLink && fieldValue ? 2 : undefined}
        >
          <FormLabel
            isRequired={required}
            mb={clickableLink && fieldValue ? 0 : undefined}
            description={
              description && (
                <Markdown linkTarget="_blank">{description}</Markdown>
              )
            }
          >
            {label}
          </FormLabel>
          {clickableLink && fieldValue && (
            <Link
              flexShrink={0}
              fontWeight="normal"
              color="base.content.medium"
              _hover={{ color: 'base.content.strong' }}
              href={clickableLink.url.replaceAll(
                '{value}',
                encodeURIComponent(fieldValue),
              )}
              target="_blank"
              isExternal
            >
              {clickableLink.label}
            </Link>
          )}
        </Flex>
      )}
      {/* Dropdown row option content */}
      <Flex>
        <Box flex={1}>
          <SingleSelect
            name="choose-dropdown-option"
            colorScheme="secondary"
            isClearable={!required}
            items={items}
            onChange={(e) => !readOnly && fieldOnChange(e)}
            value={fieldValue ?? defaultValue}
            placeholder={placeholder}
            ref={ref}
            data-test={`${name}-autocomplete`}
            noOptionsMessage={noOptionsMessage}
            onRefresh={onRefresh}
            isRefreshLoading={loading}
            freeSolo={freeSolo}
            isSearchable={isSearchable}
            showSelectedDescription={leadWithDescription}
            selectedLabelPrefix={selectedLabelPrefix}
            addNew={
              addNewOption && !readOnly
                ? {
                    type: addNewOption.type,
                    label: addNewOption.label,
                    onSelected:
                      addNewOption?.type === 'modal'
                        ? onNewOptionModalOpen
                        : onNewOptionInlineSelected,
                    isCreating: isCreatingNewOption,
                    validate: INLINE_ADD_NEW_VALIDATE[addNewOption.id],
                  }
                : undefined
            }
          />
        </Box>
      </Flex>
      {isError && <FormErrorMessage>{error?.message}</FormErrorMessage>}
      {/* the input state in the modal is reset on unmount */}
      {addNewOption?.type === 'modal' && isNewOptionModalOpen && (
        <AddNewOptionModal
          addNewId={addNewOption.id}
          onClose={onNewOptionModalClose}
          onSubmit={onNewOptionModalSubmit}
        />
      )}
    </FormControl>
  )
}

export default ControlledAutocomplete
