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

// The panel never flips above its field, so fields near the end of the form
// need extra scroll space to show all of it.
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
