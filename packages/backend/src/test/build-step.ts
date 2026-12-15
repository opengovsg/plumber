import { randomUUID } from 'node:crypto'

import type { PartialModelObject } from 'objection'

import Step from '@/models/step'

const TEST_FLOW_ID = '00000000-0000-4000-8000-000000000001'

// Unit tests get real Step instances, so the data has every field the model declares.
export const buildStep = (fields: PartialModelObject<Step> = {}): Step =>
  Step.fromJson(
    {
      id: randomUUID(),
      flowId: TEST_FLOW_ID,
      type: 'action',
      status: 'completed',
      position: 1,
      parameters: {},
      config: {},
      version: 1,
      ...fields,
    },
    { skipValidation: true },
  )
