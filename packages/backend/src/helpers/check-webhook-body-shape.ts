// Bounds the nulls JSON.stringify writes for holes, while still accepting forms that skip a few indices.
export const MAX_ARRAY_HOLES = 1000

// Objection deep-clones dataOut recursively, which overflows the stack a few thousand levels down.
export const MAX_BODY_DEPTH = 100

export type WebhookBodyShape = 'ok' | 'too-many-array-holes' | 'too-deep'

type Frame = { children: unknown[]; next: number }

const isContainer = (value: unknown): value is object =>
  value !== null && typeof value === 'object'

// IMPORTANT: keeps one frame per nesting level and reads only present elements, so wide, deep and 2^32-length bodies stay cheap.
export const checkWebhookBodyShape = (root: unknown): WebhookBodyShape => {
  let holes = 0
  const frames: Frame[] = []

  const enter = (value: object): WebhookBodyShape => {
    if (frames.length >= MAX_BODY_DEPTH) {
      return 'too-deep'
    }

    const children = Object.values(value)

    if (Array.isArray(value)) {
      holes += value.length - children.length

      if (holes > MAX_ARRAY_HOLES) {
        return 'too-many-array-holes'
      }
    }

    frames.push({ children, next: 0 })

    return 'ok'
  }

  if (!isContainer(root)) {
    return 'ok'
  }

  const rootShape = enter(root)

  if (rootShape !== 'ok') {
    return rootShape
  }

  for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
    if (frame.next === frame.children.length) {
      frames.pop()
      continue
    }

    const child = frame.children[frame.next]
    frame.next++

    if (!isContainer(child)) {
      continue
    }

    const childShape = enter(child)

    if (childShape !== 'ok') {
      return childShape
    }
  }

  return 'ok'
}
