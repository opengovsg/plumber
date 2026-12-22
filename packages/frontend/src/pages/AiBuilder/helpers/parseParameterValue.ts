export type Segment =
  | { type: 'text'; text: string }
  | { type: 'variable'; label: string; stepId: string; path: string }

const VARIABLE_REGEX = /\{\{step\.([^.}]+)\.([^}]+)\}\}/gu
const HEX_MODIFIER_SUFFIX_REGEX = /\|[a-fA-F0-9]+$/u

export const parseParameterValue = (value: string): Segment[] => {
  const segments: Segment[] = []
  let lastIndex = 0

  VARIABLE_REGEX.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = VARIABLE_REGEX.exec(value)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: value.slice(lastIndex, match.index) })
    }

    const stepId = match[1]
    const rawPath = match[2].replace(HEX_MODIFIER_SUFFIX_REGEX, '')
    const lastSegment = rawPath.split('.').pop() ?? rawPath
    const withSpaces = lastSegment.replaceAll('_', ' ')

    const label =
      withSpaces.charAt(0).toUpperCase() + withSpaces.slice(1).toLowerCase()

    segments.push({ type: 'variable', label, stepId, path: rawPath })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < value.length) {
    segments.push({ type: 'text', text: value.slice(lastIndex) })
  }

  return segments
}
