import { COMMON_DATE_FORMATS } from '@plumber/shared'
import { z } from 'zod'

import { ensureZodEnumValue } from '@/helpers/zod-utils'

// Each label is the format pattern and each description is an example, so users compare options by shape.
// Patterns use DD/MM/YYYY for dates, hh for 12-hour and HH for 24-hour time.
export const commonDateFormats = COMMON_DATE_FORMATS

const formatStringsEnum = z.enum(commonDateFormats)

export const commonDateFormatOptions = [
  {
    label: 'DD/MM/YY',
    description: '25/03/24',
    value: ensureZodEnumValue(formatStringsEnum, 'dd/LL/yy'),
  },
  {
    label: 'DD/MM/YYYY',
    description: '25/03/2024',
    value: ensureZodEnumValue(formatStringsEnum, 'dd/LL/yyyy'),
  },
  {
    label: 'DD MMM YYYY',
    description: '25 Mar 2024',
    value: ensureZodEnumValue(formatStringsEnum, 'dd LLL yyyy'),
  },
  {
    label: 'DD MMMM YYYY',
    description: '25 March 2024',
    value: ensureZodEnumValue(formatStringsEnum, 'dd LLLL yyyy'),
  },
  {
    label: 'YYYY/MM/DD',
    description: '2024/03/25',
    value: ensureZodEnumValue(formatStringsEnum, 'yyyy/LL/dd'),
  },
  {
    label: 'YYYY-MM-DD',
    description: '2024-03-25',
    value: ensureZodEnumValue(formatStringsEnum, 'yyyy-LL-dd'),
  },
  {
    label: 'hh:mm am/pm',
    description: '01:04 pm',
    value: ensureZodEnumValue(formatStringsEnum, 'hh:mm a'),
  },
  {
    label: 'hh:mm:ss am/pm',
    description: '01:04:05 pm',
    value: ensureZodEnumValue(formatStringsEnum, 'hh:mm:ss a'),
  },
  {
    label: 'HH:mm (24-hour)',
    description: '13:04',
    value: ensureZodEnumValue(formatStringsEnum, 'HH:mm'),
  },
  {
    label: 'DD MMM YYYY hh:mm am/pm',
    description: '25 Mar 2024 01:04 pm',
    value: ensureZodEnumValue(formatStringsEnum, 'dd LLL yyyy hh:mm a'),
  },
  {
    label: 'DD MMM YYYY hh:mm:ss am/pm',
    description: '25 Mar 2024 01:04:05 pm',
    value: ensureZodEnumValue(formatStringsEnum, 'dd LLL yyyy hh:mm:ss a'),
  },
]
