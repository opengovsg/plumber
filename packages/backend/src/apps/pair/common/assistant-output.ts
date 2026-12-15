import type {
  IDataOutMetadata,
  IDataOutMetadatum,
  IExecutionStep,
  IJSONObject,
} from '@plumber/types'

// Matches GatherSG's prefix, so both apps' encoded keys look alike in stored data.
const HEX_ENCODED_KEY_PREFIX = '__HEX_ENCODED__'

// Characters that variable paths ({{step.<id>.<key>}}) cannot hold.
const UNSAFE_KEY_CHAR_REGEX = /[^a-zA-Z0-9-_ ]/

/**
 * Pair field names can hold any character (e.g. "Dose (mg)"). Encoding keeps
 * them usable as variables while the label shows the original name.
 */
export const encodeOutputKeys = (output: IJSONObject): IJSONObject => {
  const encoded: IJSONObject = {}

  for (const [name, value] of Object.entries(output)) {
    const key = UNSAFE_KEY_CHAR_REGEX.test(name)
      ? `${HEX_ENCODED_KEY_PREFIX}${Buffer.from(name).toString('hex')}`
      : name
    encoded[key] = value
  }

  return encoded
}

const decodeOutputKey = (key: string): string =>
  key.startsWith(HEX_ENCODED_KEY_PREFIX)
    ? Buffer.from(key.slice(HEX_ENCODED_KEY_PREFIX.length), 'hex').toString(
        'utf8',
      )
    : key

export const getAssistantDataOutMetadata = async (
  executionStep: IExecutionStep,
): Promise<IDataOutMetadata | null> => {
  const { dataOut } = executionStep

  if (!dataOut) {
    return null
  }

  const metadata: Record<string, IDataOutMetadatum> = {}

  for (const [index, [key, value]] of Object.entries(dataOut).entries()) {
    const order = index + 1
    // Tags fields are arrays. Marking them as one variable joins the tags
    // instead of listing each tag separately.
    metadata[key] = Array.isArray(value)
      ? {
          label: decodeOutputKey(key),
          type: 'array',
          displayedValue: value.join(', '),
          order,
        }
      : { label: decodeOutputKey(key), type: 'ai_response', order }
  }

  return metadata
}
