import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { scrollPanelIntoView } from './suggestionsPanelScroll'

export const getPanelWidth = (spanForm: boolean, formWidth?: number) => {
  if (!spanForm) {
    return '100%'
  }

  return formWidth === undefined ? '55vw' : `${formWidth}px`
}

interface UseSuggestionsPanelOptions {
  isOpen: boolean
  // Two-column rows are narrow and sit mid-row, so their panel spans the form
  // to line up with the inputs above and below.
  spanForm?: boolean
}

export const useSuggestionsPanel = ({
  isOpen,
  spanForm,
}: UseSuggestionsPanelOptions) => {
  const fieldRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [formBox, setFormBox] = useState<{ skid: number; width: number }>()

  useLayoutEffect(() => {
    const field = fieldRef.current
    const form = field?.closest('form')

    if (!isOpen || !spanForm || !field || !form) {
      return
    }

    const fieldRect = field.getBoundingClientRect()
    const formRect = form.getBoundingClientRect()

    setFormBox({ skid: formRect.left - fieldRect.left, width: formRect.width })
  }, [isOpen, spanForm])

  useEffect(() => {
    if (!isOpen) {
      return
    }

    let removeScrollSpace: (() => void) | undefined
    let isPointerDown = false

    const onPointerDown = () => {
      isPointerDown = true
    }

    const onPointerEnd = () => {
      isPointerDown = false
    }

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)

    // Waits for the lazy-mounted panel to mount and get positioned.
    const timeout = setTimeout(() => {
      if (fieldRef.current && panelRef.current) {
        removeScrollSpace = scrollPanelIntoView(
          fieldRef.current,
          panelRef.current,
        )
      }
    }, 150)

    return () => {
      clearTimeout(timeout)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)

      if (!removeScrollSpace) {
        return
      }

      if (!isPointerDown) {
        removeScrollSpace()

        return
      }

      // Pressing a button blurs the field before the click lands. Moving the
      // layout before release would make that click miss the button.
      const release = new AbortController()

      const onRelease = () => {
        release.abort()
        setTimeout(() => removeScrollSpace?.())
      }

      for (const event of ['pointerup', 'pointercancel']) {
        window.addEventListener(event, onRelease, { signal: release.signal })
      }
    }
  }, [isOpen])

  return { fieldRef, panelRef, formBox }
}
