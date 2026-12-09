import { Popover } from '@chakra-ui/react'
import { useLayoutEffect, useRef, useState } from 'react'

import { describePipe, usePipeSearch } from './pickerData'
import { type PickerProps, PickerPanel, Row } from './PickerPanel'

/** Opens a searchable list of the user's pipes from whatever `renderAnchor` draws. */
export default function PipePicker({
  placement,
  offset,
  panelWidth,
  docked,
  renderAnchor,
  onPickerChange,
  onSelectPipe,
}: PickerProps & {
  onSelectPipe: (name: string, pipeId: string) => void
}) {
  const [isOpen, setIsOpen] = useState(false)
  // Runs before paint, so the page reacts on the same frame as the tap.
  useLayoutEffect(() => {
    onPickerChange?.('pipe', isOpen)
  }, [isOpen, onPickerChange])
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const { pipes, loading } = usePipeSearch(isOpen, query)
  const close = () => {
    setIsOpen(false)
    setQuery('')
  }

  return (
    <Popover
      isOpen={isOpen}
      onClose={close}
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
        label="Your pipes"
        placeholder="Search pipes"
        inputRef={searchRef}
        query={query}
        onQueryChange={setQuery}
        emptyText={loading ? 'Searching…' : 'No pipes match your search.'}
        isEmpty={pipes.length === 0}
        width={panelWidth}
        docked={docked}
      >
        {pipes.map((pipe) => (
          <Row
            key={pipe.id}
            label={pipe.name}
            caption={describePipe(pipe)}
            onClick={() => {
              close()
              onSelectPipe(pipe.name, pipe.id)
            }}
          />
        ))}
      </PickerPanel>
    </Popover>
  )
}
