import type { Span } from 'dd-trace'
import { vi } from 'vitest'

import tracer from '@/helpers/tracer'

// dd-trace does not export its span class, so read the prototype off a throwaway span.
export const spyOnSpanTags = () => {
  const probe = tracer.startSpan('test.span-prototype')
  // SAFETY: every dd-trace span shares this prototype, which defines addTags.
  const prototype = Object.getPrototypeOf(probe) as Span
  probe.finish()

  return vi.spyOn(prototype, 'addTags')
}
