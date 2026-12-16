import type { IFieldDropdown, IFieldText } from '@plumber/types'
import z from 'zod'

import { ensureZodObjectKey } from '@/helpers/zod-utils'

import type { TransformSpec } from './transform-spec'

export const fixedFieldsSchema = z.object({
  transformId: z.string(),
  valueToTransform: z.string(),
})

export const SELECT_TRANSFORM_DROPDOWN_FIELD_KEY = ensureZodObjectKey(
  fixedFieldsSchema,
  'transformId',
)

export const VALUE_TO_TRANSFORM_FIELD_KEY = ensureZodObjectKey(
  fixedFieldsSchema,
  'valueToTransform',
)

export const VALUE_TO_TRANSFORM_FIELD = {
  label: 'Value to change',
  key: VALUE_TO_TRANSFORM_FIELD_KEY,
  type: 'string' as const,
  required: true,
  variables: true,
  hiddenIf: {
    fieldKey: SELECT_TRANSFORM_DROPDOWN_FIELD_KEY,
    op: 'is_empty',
  },
} satisfies IFieldText

export const createSelectTransformDropdown = (
  transforms: TransformSpec[],
): IFieldDropdown => ({
  label: 'What do you want to do?',
  key: SELECT_TRANSFORM_DROPDOWN_FIELD_KEY,
  type: 'dropdown' as const,
  required: true,
  variables: false,
  showOptionValue: false,
  // The first transform is the most common, so a new step starts on it.
  value: transforms[0]?.id,
  options: transforms.map((t) => ({
    ...t.dropdownConfig,
    value: t.id,
  })),
})
