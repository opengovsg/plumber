import type { IGlobalVariable, IRawAction } from '@plumber/types'
import z, { ZodError } from 'zod'

import StepError, { GenericSolution } from '@/errors/step'
import { firstZodParseError } from '@/helpers/zod-utils'

import { fixedFieldsSchema } from '../../common/fixed-fields'
import { setUpActionFields } from '../../common/set-up-action-fields'
import getDataOutMetadata from './get-data-out-metadata'
import { lowercase, uppercase } from './transforms/change-case'

const transformsById = {
  [lowercase.id]: lowercase,
  [uppercase.id]: uppercase,
}

const paramsSchema = fixedFieldsSchema.extend({
  transformId: z.enum([lowercase.id, uppercase.id]),
})

const getParams = ($: IGlobalVariable): z.infer<typeof paramsSchema> => {
  try {
    return paramsSchema.parse($.step.parameters)
  } catch (error) {
    if (!(error instanceof ZodError)) {
      throw error
    }

    throw new StepError({
      name: `Configuration problem: '${firstZodParseError(error)}'`,
      solution: GenericSolution.ReconfigureInvalidField,
      kind: 'config',
    })
  }
}

const action: IRawAction = {
  name: 'Format text',
  key: 'formatText',
  description: 'Change text to all uppercase or all lowercase',
  arguments: setUpActionFields({
    commonFields: [],
    transforms: [lowercase, uppercase],
  }),

  getDataOutMetadata,

  async run($) {
    const { transformId, valueToTransform } = getParams($)

    await transformsById[transformId].transformData($, valueToTransform)
  },
}

export default action
