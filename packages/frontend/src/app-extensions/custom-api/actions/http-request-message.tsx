import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

const dataInSchema = z.object({
  // A step created without a method sends a GET request.
  method: z
    .string()
    .nullish()
    .transform((method) => method || 'GET'),
  url: z.string(),
})

const dataOutSchema = z.object({ data: z.unknown() })

const responseFieldsSchema = z.record(z.string(), z.unknown())

// IMPORTANT: a URL's query string and user info can hold secrets, so the
// message must never show them.
const getSafeUrl = (rawUrl: string): string | null => {
  try {
    const { host, pathname: rawPathname } = new URL(rawUrl)
    // The backend's HTTP client sends only one leading slash.
    const pathname = rawPathname.replace(/^\/+/, '/')

    return pathname === '/' ? host : `${host}${pathname}`
  } catch {
    return null
  }
}

const getResponseText = (data: unknown): string => {
  const fields = responseFieldsSchema.safeParse(data)

  if (!fields.success) {
    return 'a response'
  }

  const count = Object.keys(fields.data).length

  return `${count} ${count === 1 ? 'field' : 'fields'}`
}

const HttpRequestMessage = ({
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = dataInSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const url = getSafeUrl(dataIn.data.url)

  return (
    <GuidingMessage>
      Plumber sent a test {dataIn.data.method} request to{' '}
      {url ? (
        <MessageValue>
          {truncateConditionLabel(url, MAX_VALUE_LENGTH)}
        </MessageValue>
      ) : (
        'your API'
      )}{' '}
      and received {getResponseText(dataOut.data.data)} from the API.
    </GuidingMessage>
  )
}

export default HttpRequestMessage
