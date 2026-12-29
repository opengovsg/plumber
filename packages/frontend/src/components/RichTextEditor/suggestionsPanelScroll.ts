const VIEWPORT_MARGIN = 16

const getScrollParent = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement

  while (parent) {
    if (['auto', 'scroll'].includes(getComputedStyle(parent).overflowY)) {
      return parent
    }

    parent = parent.parentElement
  }

  return null
}

/**
 * Scrolls the field up just enough to bring the whole suggestions panel into
 * view. Never pushes the field itself out of view.
 *
 * Returns a function that removes any scroll space this added.
 */
export const scrollPanelIntoView = (
  field: HTMLElement,
  panel: HTMLElement,
): (() => void) => {
  const scrollParent = getScrollParent(field)
  const form = field.closest('form')

  if (!scrollParent || !form) {
    return () => undefined
  }

  const overflow =
    panel.getBoundingClientRect().bottom + VIEWPORT_MARGIN - window.innerHeight

  const room =
    field.getBoundingClientRect().top -
    scrollParent.getBoundingClientRect().top -
    VIEWPORT_MARGIN

  const delta = Math.min(overflow, room)

  if (delta <= 0) {
    return () => undefined
  }

  const scrollLeft =
    scrollParent.scrollHeight -
    scrollParent.clientHeight -
    scrollParent.scrollTop

  if (delta > scrollLeft) {
    // IMPORTANT: padding on the scroll parent would lift the sticky test bar.
    form.style.paddingBottom = `${Math.ceil(delta - scrollLeft)}px`
  }

  scrollParent.scrollBy({ top: delta, behavior: 'smooth' })

  return () => {
    form.style.paddingBottom = ''
  }
}
