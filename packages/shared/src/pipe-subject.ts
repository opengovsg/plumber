export type PipeId = string & { readonly __brand: 'PipeId' }

const PIPE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const parsePipeId = (value: string): PipeId | null => {
  if (!PIPE_ID_PATTERN.test(value)) {
    return null
  }

  return value as PipeId
}

export type PipeSubjectPlace = 'opening' | 'later'

// IMPORTANT: Never put the pipe name here. Any editor can set it, and user-role text is what the model trusts most.
export const buildPipeSubjectSentence = ({
  pipeId,
  place,
}: {
  pipeId: PipeId
  place: PipeSubjectPlace
}): string => {
  const sentence = `I've selected my pipe (id: ${pipeId}).`

  if (place === 'opening') {
    return `${sentence} Read this pipe and help me change it.`
  }

  return sentence
}

export const readLastPipeSubject = (
  entries: readonly {
    author: 'user' | 'assistant' | 'system'
    text: string
  }[],
): { pipeId: PipeId } | null => {
  // A shared /g regex would keep lastIndex across requests.
  const pattern = new RegExp(
    "I've selected my pipe \\(id: ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\)\\.",
    'gi',
  )

  let latest: { pipeId: PipeId } | null = null

  for (const entry of entries) {
    if (entry.author !== 'user') {
      continue
    }

    for (const match of entry.text.matchAll(pattern)) {
      const pipeId = parsePipeId(match[1] ?? '')

      if (pipeId) {
        latest = { pipeId }
      }
    }
  }

  return latest
}
