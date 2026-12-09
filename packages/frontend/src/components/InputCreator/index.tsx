import type { IField, IFieldDropdownOption } from '@plumber/types'
import { useContext } from 'react'
import { useFormContext } from 'react-hook-form'

import AttachmentSuggestions from '@/components/AttachmentSuggestions'
import ControlledAutocomplete from '@/components/ControlledAutocomplete'
import DragDropInput from '@/components/DragDropInput'
import GroupedMultiRow from '@/components/GroupedMultiRow'
import MultiRowInput from '@/components/InputCreator/MultiRowInput'
import MultiSelect from '@/components/MultiSelect'
import RichTextEditor from '@/components/RichTextEditor'
import RichTextEditorWithPresets from '@/components/RichTextEditorWithPresets'
import TextField from '@/components/TextField'
import { EditorContext } from '@/contexts/Editor'
import { getDefaultValue } from '@/helpers/editor'
import { getNoOptionsMessage } from '@/helpers/getNoOptionsMessage'
import {
  shouldHideEmptySourceDropdown,
  useIsFieldHidden,
} from '@/helpers/isFieldHidden'
import useDynamicData from '@/hooks/useDynamicData'

import { COLLABORATOR_RESTRICTED_ADDNEW_IDS } from '../Editor/constants'
import BooleanRadio from './BooleanRadio'
import {
  useDateFormatPreview,
  useSuggestedDateFormat,
} from './date-format-preview'
import TabbedInput from './TabbedInput'

export interface InputCreatorProps {
  schema: IField
  namePrefix?: string
  stepId?: string
  parentType?: string
  autoFocus?: boolean
}

interface RawOption {
  name: string
  value: string
}

const NO_OPTIONS: IFieldDropdownOption[] = []

const optionGenerator = (options: RawOption[]): IFieldDropdownOption[] =>
  options?.map(({ name, value }) => ({ label: name as string, value }))

export default function InputCreator(props: InputCreatorProps): JSX.Element {
  const { schema, namePrefix, stepId, parentType, autoFocus } = props
  const formContext = useFormContext()

  const {
    key: name,
    label,
    required,
    readOnly = false,
    value,
    description,
    clickToCopy,
    variables,
    type,
    placeholder,
    tooltipText,
    noVariablesMessage,
  } = schema

  /**
   * there are some fields that collaborators cannot edit
   * such as slack channels, telegram chats, and excel files
   */
  const { flow } = useContext(EditorContext)

  const canCollaboratorAddNew =
    schema.type === 'dropdown' &&
    !COLLABORATOR_RESTRICTED_ADDNEW_IDS.find(
      (addNewId) => addNewId === schema.addNewOption?.id,
    ) &&
    flow?.role !== 'owner'

  const isReadOnly =
    // flow is an empty object if it is not in the editor
    (Object.keys(flow).length > 0 && flow?.role === 'viewer') || readOnly

  const computedName = namePrefix ? `${namePrefix}.${name}` : name

  const { data, error, loading, missingSourceArguments, refetch } =
    useDynamicData(stepId, schema, computedName)

  // NOTE: we handle visibility in InputCreator instead of in FlowSubStep
  // because MultiRow recursively renders InputCreator.
  const isHidden = useIsFieldHidden(namePrefix, schema)

  const { options: previewedOptions, selectedLabelPrefix } =
    useDateFormatPreview(
      schema.type === 'dropdown' ? (schema.options ?? NO_OPTIONS) : NO_OPTIONS,
      schema.type === 'dropdown' ? schema.dateFormatPreview : undefined,
      namePrefix,
      name,
    )

  const suggestedDateFormat = useSuggestedDateFormat(
    schema.type === 'dropdown' ? (schema.options ?? NO_OPTIONS) : NO_OPTIONS,
    schema.type === 'dropdown' ? schema.dateFormatPreview : undefined,
    namePrefix,
    name,
  )

  if (isHidden) {
    return <></>
  }

  if (type === 'boolean-radio') {
    return (
      <BooleanRadio
        name={computedName}
        label={label}
        description={description}
        required={required}
        defaultValue={value as boolean}
        options={schema?.options}
      />
    )
  }

  if (type === 'dragdrop') {
    return (
      <DragDropInput
        description={description}
        label={label}
        name={computedName}
        required={required}
        autoComplete={schema.autoComplete}
        placeholder={schema.placeholder}
      />
    )
  }

  if (type === 'dropdown') {
    const preparedOptions = schema.options
      ? previewedOptions
      : optionGenerator(data)

    if (
      shouldHideEmptySourceDropdown(schema, preparedOptions, loading, !!error)
    ) {
      return <></>
    }

    const noOptionsMessage = getNoOptionsMessage({
      field: schema,
      options: preparedOptions,
      loading,
      failed: !!error,
      missingSourceArguments,
    })

    return (
      <ControlledAutocomplete
        isSearchable={schema.isSearchable ?? true}
        name={computedName}
        required={required}
        freeSolo={schema.allowArbitrary}
        options={preparedOptions}
        defaultValue={value as string}
        description={description}
        loading={loading}
        // if schema source is defined, dynamic data is supported
        onRefresh={schema.source ? () => refetch() : undefined}
        showOptionValue={schema.showOptionValue ?? true}
        leadWithDescription={schema.leadWithDescription}
        selectedLabelPrefix={selectedLabelPrefix}
        addNewOption={
          schema.addNewOption &&
          (flow.role === 'owner' || canCollaboratorAddNew)
            ? schema.addNewOption
            : undefined
        }
        clickableLink={schema.clickableLink}
        label={label}
        placeholder={placeholder}
        variableTypes={schema.variableTypes}
        noOptionsMessage={noOptionsMessage}
        suggestedValue={suggestedDateFormat}
      />
    )
  }

  if (type === 'rich-text') {
    if (schema?.presets?.length) {
      return (
        <RichTextEditorWithPresets
          name={computedName}
          basePath={namePrefix}
          presets={schema?.presets}
          required={required}
          label={label}
          description={description}
          placeholder={placeholder}
          variablesEnabled={variables}
          noVariablesMessage={noVariablesMessage}
          customRteMenuOptions={schema?.customRteMenuOptions}
          defaultValue={getDefaultValue(formContext, schema?.defaultValue)}
        />
      )
    }

    return (
      <RichTextEditor
        name={computedName}
        required={required}
        label={label}
        description={description}
        placeholder={placeholder}
        variablesEnabled={variables}
        isRich
        noVariablesMessage={noVariablesMessage}
        customRteMenuOptions={schema?.customRteMenuOptions}
        variableTypes={schema.variableTypes}
        supportTableDisplay={schema.supportTableDisplay}
        previewType={schema.previewType}
        defaultValue={getDefaultValue(formContext, schema?.defaultValue)}
      />
    )
  }

  if (type === 'string' || type === 'multiline') {
    // A tabbed field's label and description belong to the wrapper, so the
    // input itself renders neither.
    const tabs = schema.type === 'string' ? schema.tabs : undefined

    const input = variables ? (
      <RichTextEditor
        name={computedName}
        required={required}
        label={tabs ? undefined : label}
        description={tabs ? undefined : description}
        placeholder={placeholder}
        isSingleLine={parentType === 'multicol'}
        variablesEnabled
        tooltipText={tabs ? undefined : tooltipText}
        variableTypes={schema.variableTypes}
        parentType={parentType}
        autoFocus={autoFocus}
        singleVariableSelection={schema.singleVariableSelection}
        noVariablesMessage={noVariablesMessage}
        hidesOptionalLabel={schema.defaultsToFlowOwnerEmail}
      />
    ) : (
      <TextField
        defaultValue={value}
        required={required}
        placeholder={placeholder}
        readOnly={isReadOnly}
        name={computedName}
        label={tabs ? undefined : label}
        multiline={type === 'multiline'}
        description={tabs ? undefined : description}
        clickToCopy={clickToCopy}
      />
    )

    if (!tabs) {
      return input
    }

    return (
      <TabbedInput
        name={namePrefix ? `${namePrefix}.${tabs.key}` : tabs.key}
        label={label}
        required={required}
        tooltipText={tooltipText}
        tabs={tabs}
        readOnly={isReadOnly}
        stepId={stepId}
      >
        {input}
      </TabbedInput>
    )
  }

  if (type === 'attachment') {
    return (
      <AttachmentSuggestions
        name={computedName}
        label={label}
        description={description}
        variableTypes={schema.variableTypes}
        required={required}
        maxFiles={schema.maxFiles}
        disableUpload={schema.disableUpload}
      />
    )
  }

  if (type === 'multiselect') {
    return (
      <MultiSelect
        name={computedName}
        label={label}
        description={description}
        variableTypes={schema.variableTypes}
        placeholder={placeholder}
      />
    )
  }

  if (type === 'multirow' || type === 'multirow-multicol') {
    return (
      <MultiRowInput
        schema={schema}
        computedName={computedName}
        autofillable={'autofillable' in schema && schema.autofillable}
        maxAutofillOptions={
          'maxAutofillOptions' in schema ? schema.maxAutofillOptions : undefined
        }
        // These are InputCreatorProps which MultiRowInput/MultiRow will forward.
        stepId={stepId}
        maxRows={schema.maxRows}
        defaultValue={getDefaultValue(formContext, schema?.defaultValue)}
      />
    )
  }

  if (type === 'grouped-multirow') {
    return (
      <GroupedMultiRow
        name={computedName}
        label={label}
        description={description}
        subFields={schema.subFields}
        required={required}
        maxGroups={schema.maxGroups}
        maxRowsPerGroup={schema.maxRowsPerGroup}
        addRowButtonText={schema.addRowButtonText}
        addGroupButtonText={schema.addGroupButtonText}
        // Forwarded to the inner MultiRow / InputCreator.
        stepId={stepId}
      />
    )
  }

  return <></>
}
