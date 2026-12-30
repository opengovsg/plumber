import {
  Box,
  Flex,
  Icon,
  Image,
  Popover,
  PopoverAnchor,
  PopoverTrigger,
  Tooltip,
  useDisclosure,
} from '@chakra-ui/react'
import { useEffect, useRef, useState } from 'react'
import { BiPlus } from 'react-icons/bi'

import { PipeIcon } from '@/components/Icons'

import { stripFormIdPrefix } from '../helpers'
import { formListEmptyText, useFormOptions, usePipeSearch } from './pickerData'
import { PickerPanel, Row } from './PickerPanel'

// One width for every step, so the panel does not resize as you move between them.
const PANEL_WIDTH = '240px'

type Step = 'choose' | 'form' | 'pipe'

interface ComposerToolsProps {
  isDisabled?: boolean
  onSelectForm?: (label: string, connectionId: string) => void
  onAddForm?: () => void
  onSelectPipe?: (name: string, pipeId: string) => void
  /** Without pipes, the pipe option stays visible but disabled, so users learn it exists. */
  hasPipes?: boolean
}

/** Bottom-left of the start-page input: a plus that opens a small panel to add a form or pipe. */
export default function ComposerTools({
  isDisabled,
  onSelectForm,
  onAddForm,
  onSelectPipe,
  hasPipes = true,
}: ComposerToolsProps) {
  const { isOpen, onOpen, onClose } = useDisclosure()
  const [step, setStep] = useState<Step>('choose')
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const { forms, ...formStatus } = useFormOptions(isOpen && step === 'form')
  const { pipes, loading } = usePipeSearch(isOpen && step === 'pipe', query)

  useEffect(() => {
    if (!isOpen) {
      setStep('choose')
      setQuery('')
    }
  }, [isOpen])

  const goTo = (next: Step) => {
    setQuery('')
    setStep(next)
  }

  const normalisedQuery = query.trim().toLowerCase()

  const matchingForms = forms.filter((form) =>
    stripFormIdPrefix(form.name).toLowerCase().includes(normalisedQuery),
  )

  return (
    <Popover
      isOpen={isOpen}
      onOpen={onOpen}
      onClose={onClose}
      initialFocusRef={step === 'choose' ? undefined : searchRef}
      placement="top-start"
      offset={[0, 12]}
      isLazy
    >
      <PopoverAnchor>
        <Flex align="center" minW={0}>
          {/* A plain button. The theme's IconButton adds a minimum height and a pink border. */}
          <PopoverTrigger>
            <Flex
              as="button"
              type="button"
              aria-label="Add a form or pipe"
              disabled={isDisabled}
              align="center"
              justify="center"
              boxSize="36px"
              flexShrink={0}
              borderRadius="full"
              color="base.content.medium"
              _hover={{ bg: '#F2F2F3' }}
              _active={{ bg: '#E8E8EA' }}
              _expanded={{ bg: '#F2F2F3' }}
              _disabled={{ opacity: 0.4, cursor: 'not-allowed' }}
              _focus={{ boxShadow: 'none', outline: 'none' }}
              _focusVisible={{
                boxShadow: '0 0 0 2px var(--chakra-colors-base-divider-strong)',
                outline: 'none',
              }}
            >
              <Icon as={BiPlus} boxSize={5} />
            </Flex>
          </PopoverTrigger>
        </Flex>
      </PopoverAnchor>
      {step === 'choose' ? (
        <PickerPanel
          label="Add a form or pipe"
          emptyText=""
          isEmpty={false}
          hideSearch
          autoHeight
          width={PANEL_WIDTH}
        >
          {onSelectForm && (
            <Row
              icon={
                <Image
                  src="/apps/formsg/assets/favicon.svg"
                  boxSize={4}
                  alt=""
                />
              }
              label="Start from a form"
              onClick={() => goTo('form')}
            />
          )}
          {onSelectPipe && (
            <Tooltip
              label="You have no draft pipes to continue. Create a pipe first."
              placement="right"
              hasArrow
              isDisabled={hasPipes}
            >
              {/* A disabled button fires no hover events, so the tooltip needs this wrapper. */}
              <Box>
                <Row
                  icon={<PipeIcon boxSize={5} color="primary.500" />}
                  label="Continue a pipe"
                  isDisabled={!hasPipes}
                  onClick={() => goTo('pipe')}
                />
              </Box>
            </Tooltip>
          )}
        </PickerPanel>
      ) : step === 'form' ? (
        <PickerPanel
          label="Your forms"
          placeholder="Search forms"
          inputRef={searchRef}
          query={query}
          onQueryChange={setQuery}
          emptyText={formListEmptyText(formStatus)}
          isEmpty={matchingForms.length === 0}
          width={PANEL_WIDTH}
          onBack={() => goTo('choose')}
          footer={
            onAddForm && (
              <Row
                icon={
                  <Icon as={BiPlus} boxSize={5} color="base.content.medium" />
                }
                label="Add a new form"
                onClick={() => {
                  onClose()
                  onAddForm()
                }}
              />
            )
          }
        >
          {matchingForms.map((form) => (
            <Row
              key={form.value}
              label={stripFormIdPrefix(form.name)}
              onClick={() => {
                onClose()
                onSelectForm?.(form.name, form.value)
              }}
            />
          ))}
        </PickerPanel>
      ) : (
        <PickerPanel
          label="Your pipes"
          placeholder="Search pipes"
          inputRef={searchRef}
          query={query}
          onQueryChange={setQuery}
          emptyText={loading ? 'Searching…' : 'No pipes match your search.'}
          isEmpty={pipes.length === 0}
          width={PANEL_WIDTH}
          onBack={() => goTo('choose')}
        >
          {pipes.map((pipe) => (
            <Row
              key={pipe.id}
              label={pipe.name}
              onClick={() => {
                onClose()
                onSelectPipe?.(pipe.name, pipe.id)
              }}
            />
          ))}
        </PickerPanel>
      )}
    </Popover>
  )
}
