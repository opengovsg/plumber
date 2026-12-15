import type {
  DynamicDataOutput,
  IDynamicData,
  IGlobalVariable,
} from '@plumber/types'

import { templateSchema } from './schema'
import type { Template } from './types'

const dynamicData: IDynamicData = {
  key: 'getTemplateIds',
  name: 'Get Template IDs',
  async run($: IGlobalVariable): Promise<DynamicDataOutput> {
    try {
      const { data } = await $.http.get('/v1/templates')

      if (!data?.templates) {
        return {
          data: [],
        }
      }

      // map to dynamic data format which is { name: string; value: string }
      return {
        data: data.templates.map((template: Template) =>
          templateSchema.parse(template),
        ),
      }
    } catch (error) {
      return {
        data: [],
        error: {
          message: error instanceof Error ? error.message : String(error),
        },
      }
    }
  },
}

export default dynamicData
