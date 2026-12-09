import { Icon, Popover } from '@chakra-ui/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BiPlus } from 'react-icons/bi'

import { stripFormIdPrefix } from '../helpers'
import { useFormOptions } from './pickerData'
import { type PickerProps, PickerPanel, Row } from './PickerPanel'

/** Opens a searchable list of the user's forms from whatever `renderAnchor` draws. */
export default function FormPicker({
  placement,
  offset,
  panelWidth,
  docked,
  renderAnchor,
  onPickerChange,
  onSelectForm,
  onAddForm,
  isAddFormOpen,
}: PickerProps & {
  onSelectForm: (label: string, connectionId: string) => void
  onAddForm?: () => void
  /** While the add-form modal is open, the panel stays so the page keeps its state. */
  isAddFormOpen?: boolean
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [isAdding, setIsAdding] = useState(false)
  const holdOpen = isAdding && isAddFormOpen === true
  useEffect(() => {
    if (!isAddFormOpen) {
      setIsAdding(false)
    }
  }, [isAddFormOpen])
  // Runs before paint, so the page reacts on the same frame as the tap.
  useLayoutEffect(() => {
    onPickerChange?.('form', isOpen)
  }, [isOpen, onPickerChange])
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const { forms, isLoaded } = useFormOptions(isOpen)

  const close = () => {
    setIsOpen(false)
    setQuery('')
  }
  const normalisedQuery = query.trim().toLowerCase()
  const matches = forms.filter((form) =>
    stripFormIdPrefix(form.name).toLowerCase().includes(normalisedQuery),
  )

  return (
    <Popover
      isOpen={isOpen}
      onClose={holdOpen ? () => undefined : close}
      closeOnBlur={!holdOpen}
      initialFocusRef={searchRef}
      placement={placement}
      flip={false}
      offset={offset}
      isLazy
    >
      {renderAnchor({
        isOpen,
        toggle: () => setIsOpen((open) => !open),
      })}
      <PickerPanel
        label="Your forms"
        placeholder="Search forms"
        inputRef={searchRef}
        query={query}
        onQueryChange={setQuery}
        emptyText={isLoaded ? 'No forms match your search.' : 'Loading…'}
        isEmpty={matches.length === 0}
        width={panelWidth}
        docked={docked}
        footer={
          onAddForm && (
            <Row
              icon={
                <Icon as={BiPlus} boxSize={5} color="base.content.medium" />
              }
              label="Add a new form"
              onClick={() => {
                if (isAddFormOpen === undefined) {
                  close()
                } else {
                  setIsAdding(true)
                }
                onAddForm()
              }}
            />
          )
        }
      >
        {matches.map((form) => (
          <Row
            key={form.value}
            label={stripFormIdPrefix(form.name)}
            onClick={() => {
              close()
              onSelectForm(form.name, form.value)
            }}
          />
        ))}
      </PickerPanel>
    </Popover>
  )
}
