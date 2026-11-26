import { http, HttpResponse } from 'msw'

import appConfig from '@/config/app'

/**
 * Answers Langfuse's prompt endpoint for one prompt name and label.
 *
 * Any other name or label gets a 404, so a test fails if the code asks for the wrong prompt.
 */
export const mockLangfusePrompt = ({
  name,
  label,
  prompt,
}: {
  name: string
  label: string
  prompt: string
}) =>
  http.get(
    `${appConfig.pair.rome.baseUrl}/api/public/v2/prompts/:name`,
    ({ params, request }) => {
      const requestedLabel = new URL(request.url).searchParams.get('label')

      if (params.name !== name || requestedLabel !== label) {
        return HttpResponse.json(
          { message: 'Prompt not found' },
          { status: 404 },
        )
      }

      return HttpResponse.json({
        name,
        version: 1,
        prompt,
        type: 'text',
        config: {},
        labels: [label],
        tags: [],
      })
    },
  )
