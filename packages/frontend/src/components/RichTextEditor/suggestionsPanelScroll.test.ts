// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { scrollPanelIntoView } from './suggestionsPanelScroll'

const SCROLLER_TOP = 100
const SCROLLER_HEIGHT = 600

const setRect = (element: HTMLElement, top: number, bottom: number) => {
  element.getBoundingClientRect = () =>
    new DOMRect(0, top, 0, bottom - top) as DOMRect
}

const renderDrawer = (options: {
  fieldTop: number
  panelBottom: number
  scrollLeft: number
}) => {
  const scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  const form = document.createElement('form')
  const field = document.createElement('div')
  const panel = document.createElement('div')
  form.append(field)
  scroller.append(form)
  document.body.append(scroller, panel)

  setRect(scroller, SCROLLER_TOP, SCROLLER_TOP + SCROLLER_HEIGHT)
  setRect(field, options.fieldTop, options.fieldTop + 44)
  setRect(panel, options.fieldTop + 50, options.panelBottom)

  Object.defineProperties(scroller, {
    clientHeight: { value: SCROLLER_HEIGHT },
    scrollHeight: { value: SCROLLER_HEIGHT + options.scrollLeft },
  })

  const scrollBy = vi.fn<(options: ScrollToOptions) => void>()
  scroller.scrollBy = scrollBy as typeof scroller.scrollBy

  return { field, form, panel, scrollBy }
}

describe('scrollPanelIntoView', () => {
  beforeEach(() => {
    document.body.replaceChildren()
    window.innerHeight = 700
  })

  it('does nothing when the panel already fits', () => {
    const { field, form, panel, scrollBy } = renderDrawer({
      fieldTop: 200,
      panelBottom: 600,
      scrollLeft: 0,
    })

    scrollPanelIntoView(field, panel)

    expect(scrollBy).not.toHaveBeenCalled()
    expect(form.style.paddingBottom).toBe('')
  })

  it('scrolls without adding space when the drawer can scroll far enough', () => {
    const { field, form, panel, scrollBy } = renderDrawer({
      fieldTop: 550,
      panelBottom: 900,
      scrollLeft: 300,
    })

    scrollPanelIntoView(field, panel)

    expect(scrollBy).toHaveBeenCalledWith({ top: 216, behavior: 'smooth' })
    expect(form.style.paddingBottom).toBe('')
  })

  it('adds the missing scroll space, then removes it', () => {
    const { field, form, panel, scrollBy } = renderDrawer({
      fieldTop: 550,
      panelBottom: 900,
      scrollLeft: 16,
    })

    const removeScrollSpace = scrollPanelIntoView(field, panel)

    expect(scrollBy).toHaveBeenCalledWith({ top: 216, behavior: 'smooth' })
    expect(form.style.paddingBottom).toBe('200px')

    removeScrollSpace()
    expect(form.style.paddingBottom).toBe('')
  })

  it('keeps the field inside the drawer when the panel is too tall', () => {
    const { field, panel, scrollBy } = renderDrawer({
      fieldTop: 200,
      panelBottom: 1000,
      scrollLeft: 0,
    })

    scrollPanelIntoView(field, panel)

    expect(scrollBy).toHaveBeenCalledWith({ top: 84, behavior: 'smooth' })
  })
})
