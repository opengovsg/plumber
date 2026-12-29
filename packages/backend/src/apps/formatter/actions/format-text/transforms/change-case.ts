import type { TransformSpec } from '../../../common/transform-spec'

export const lowercase = {
  id: 'lowercase' as const,

  dropdownConfig: {
    label: 'Change to lowercase',
    description: 'Tan Ah Kow → tan ah kow',
  },

  fields: [],

  transformData: async ($, valueToTransform) => {
    $.setActionItem({ raw: { result: valueToTransform.toLowerCase() } })
  },
} satisfies TransformSpec

export const uppercase = {
  id: 'uppercase' as const,

  dropdownConfig: {
    label: 'Change to UPPERCASE',
    description: 'Tan Ah Kow → TAN AH KOW',
  },

  fields: [],

  transformData: async ($, valueToTransform) => {
    $.setActionItem({ raw: { result: valueToTransform.toUpperCase() } })
  },
} satisfies TransformSpec
