import type { UnhandledFrameHandle, UnhandledFrameStrategy } from 'msw'
import { z } from 'zod'

// Postgres, Redis, LocalStack and the Datadog agent run locally. Only internet calls need handlers.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const httpFrameSchema = z.object({ request: z.instanceof(Request) })

type UnhandledFrameCallback = Exclude<
  UnhandledFrameHandle,
  UnhandledFrameStrategy
>

export const errorOnUnhandledInternetRequest: UnhandledFrameCallback = ({
  frame,
  defaults,
}) => {
  const parsed = httpFrameSchema.safeParse(frame.data)

  if (
    parsed.success &&
    LOCAL_HOSTS.has(new URL(parsed.data.request.url).hostname)
  ) {
    return
  }

  defaults.error()
}
