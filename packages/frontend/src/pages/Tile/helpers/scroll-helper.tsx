import type { RefObject } from 'react'

import { DELAY } from '../constants'

export const scrollToBottom = (parentRef: RefObject<HTMLDivElement>) => {
  setTimeout(() => {
    if (!parentRef.current) {
      return
    }

    parentRef.current.scrollTo({
      top: parentRef.current.scrollHeight,
      behavior: 'auto',
    })
  }, DELAY.SCROLL)
}

export const scrollToTop = (parentRef: RefObject<HTMLDivElement>) => {
  setTimeout(() => {
    if (!parentRef.current) {
      return
    }

    parentRef.current?.scrollTo({
      top: 0,
      behavior: 'auto',
    })
  }, DELAY.SCROLL)
}
