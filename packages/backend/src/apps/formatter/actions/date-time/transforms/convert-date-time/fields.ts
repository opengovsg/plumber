import type { IFieldDropdown } from '@plumber/types'
import z from 'zod'

import { ensureZodObjectKey } from '@/helpers/zod-utils'

import {
  commonDateFormatOptions,
  commonDateFormats,
} from '../../common/date-format-options'
import { DATE_FORMAT_PREVIEW } from '../../common/date-time-format'

export const fieldSchema = z.object({
  formatDateTimeToFormat: z.enum(commonDateFormats),
})

export const field = {
  key: ensureZodObjectKey(fieldSchema, 'formatDateTimeToFormat'),
  label: 'What format do you want to convert to?',
  leadWithDescription: true,
  dateFormatPreview: DATE_FORMAT_PREVIEW,
  placeholder: 'Select a format',
  type: 'dropdown' as const,
  required: true,
  variables: false,
  showOptionValue: false,
  options: commonDateFormatOptions,
} satisfies IFieldDropdown
