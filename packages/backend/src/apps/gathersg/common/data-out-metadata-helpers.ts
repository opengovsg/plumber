import type {
  IDataOutMetadata,
  IDataOutMetadatum,
  IJSONArray,
} from '@plumber/types'

import { parseS3Id } from '@/helpers/s3'

import { HEX_ENCODED_FIELD_PREFIX } from './constants'

// Helper function to build metadata for a single attachment entry
export const buildAttachmentMetadata = (attachment: {
  attachmentUuid?: string | null
  name?: string | null
  s3Id?: string | null
}) => {
  const name = attachment.name ?? ''

  const s3Id =
    typeof attachment.s3Id === 'string' && attachment.s3Id.length > 0
      ? attachment.s3Id
      : undefined

  return {
    attachmentUuid: { isHidden: true },
    name: { isHidden: true },
    mimeType: { isHidden: true },
    size: { isHidden: true },
    ...(s3Id
      ? {
          s3Id: {
            type: 'file' as const,
            label: name,
            displayedValue: parseS3Id(s3Id)?.objectName ?? name,
          },
        }
      : {}),
  }
}

// Helper function to decode hex-encoded field keys
export const decodeFieldKey = (key: string): string => {
  try {
    if (key.startsWith(HEX_ENCODED_FIELD_PREFIX)) {
      const hexPart = key.replace(HEX_ENCODED_FIELD_PREFIX, '')
      const decodedLabel = Buffer.from(hexPart, 'hex').toString('utf-8')

      // If decoding produces empty string, it means the hex was invalid
      // Fall back to using the original key
      if (decodedLabel === '') {
        return key
      }

      return decodedLabel
    }

    return key
  } catch {
    return key
  }
}

// Helper function to check if an array contains only attachment keys
export const isAttachmentKeyArray = (
  array: unknown[],
  attachmentKeys: string[],
): boolean => {
  // Empty arrays should not be treated as attachment arrays
  if (array.length === 0) {
    return false
  }

  return array.every(
    (item) => typeof item === 'string' && attachmentKeys.includes(item),
  )
}

// Helper function to create metadata for direct arrays
export const createArrayMetadata = (
  decodedLabel: string,
  fieldValue: unknown[],
  attachmentKeys: string[],
): IDataOutMetadata | IDataOutMetadatum[] => {
  // Handle empty arrays first
  if (fieldValue.length === 0) {
    return []
  }

  // Check for object array
  if (typeof fieldValue[0] === 'object' && fieldValue[0] !== null) {
    return createObjectArrayMetadata(decodedLabel, fieldValue as IJSONArray)
  }

  // Handle primitive array - check for attachments
  if (isAttachmentKeyArray(fieldValue, attachmentKeys)) {
    return { label: decodedLabel, isHidden: true }
  }

  // Create indexed elements
  return fieldValue.map((_, index) => ({
    type: 'text',
    label: `${decodedLabel} ${index + 1}`,
  }))
}

// Helper function to create metadata for a single field
export const createFieldMetadata = (
  key: string,
  fieldValue: unknown,
  attachmentKeys: string[],
): IDataOutMetadata | IDataOutMetadatum[] => {
  const decodedLabel = decodeFieldKey(key)

  // Handle converted primitive array (has _array property)
  // - checkbox
  if (
    typeof fieldValue === 'object' &&
    fieldValue !== null &&
    !Array.isArray(fieldValue) &&
    '_array' in fieldValue &&
    Array.isArray(fieldValue._array)
  ) {
    return createPrimitiveArrayMetadata(
      decodedLabel,
      fieldValue._array,
      attachmentKeys,
    )
  }

  // Handle array
  // - table field
  // - array of arrays
  if (Array.isArray(fieldValue)) {
    return createArrayMetadata(decodedLabel, fieldValue, attachmentKeys)
  }

  // Simple field
  return { label: decodedLabel }
}

// Helper function to create metadata for object arrays
export const createObjectArrayMetadata = (
  decodedLabel: string,
  array: IJSONArray,
): IDataOutMetadata => {
  const rowsMetadata: IDataOutMetadata = {}

  for (let i = 0; i < array.length; i++) {
    const rowObject = array[i]
    const rowMetadata: IDataOutMetadata = {}

    if (typeof rowObject === 'object' && rowObject !== null) {
      for (const nestedKey of Object.keys(rowObject)) {
        rowMetadata[nestedKey] = {
          type: 'text',
          label: `${decodedLabel} Row ${i + 1} ${nestedKey}`,
        }
      }
    }

    rowsMetadata[i] = rowMetadata
  }

  return rowsMetadata
}

// Helper function to create metadata for optional nested objects
export const createOptionalNestedMetadata = <T extends Record<string, unknown>>(
  data: T | null | undefined,
  fieldLabels: Record<keyof T, string>,
): Record<string, { label: string }> | { isHidden: true } => {
  if (!data) {
    return { isHidden: true }
  }

  const metadata: Record<string, { label: string }> = {}

  for (const [key, label] of Object.entries(fieldLabels)) {
    metadata[key] = { label }
  }

  return metadata
}

// Helper function to create metadata for the "email" object GatherSG attaches
// when a case is auto-created from an inbound email.
export const createEmailMetadata = (
  email: unknown,
): IDataOutMetadata | { isHidden: true } => {
  if (!email) {
    return { isHidden: true }
  }

  return {
    subject: { label: 'Email subject' },
    sender: {
      name: { label: 'Email sender name' },
      address: { label: 'Email sender address' },
    },
  }
}

// Helper function to create metadata for primitive arrays (with _array property)
export const createPrimitiveArrayMetadata = (
  decodedLabel: string,
  array: unknown[],
  attachmentKeys: string[],
): IDataOutMetadata => {
  // Handle attachment key arrays
  if (isAttachmentKeyArray(array, attachmentKeys)) {
    return { label: decodedLabel, isHidden: true }
  }

  // Create individual elements + _array field
  // - Hide the array elements from the variable list, this does not break
  //   existing Pipes (although the variable will appear as missing in subsequent steps)
  // - Show the array elements in the variable list, this is the intended behaviour
  const arrayElements: IDataOutMetadata = {}

  for (let i = 0; i < array.length; i++) {
    arrayElements[i] = {
      type: 'text',
      label: decodedLabel,
      isHidden: true,
    }
  }

  return {
    ...arrayElements,
    _array: {
      label: decodedLabel,
      type: 'array',
      displayedValue: array.join(', '),
    },
  }
}
