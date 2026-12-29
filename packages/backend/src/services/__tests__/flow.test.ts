// Avoid cyclic imports when loading the scheduler triggers
import '@/apps'
import '@/types/luxon-extensions'
import type { IRawTrigger } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import everyDay from '@/apps/scheduler/triggers/every-day'
import everyHour from '@/apps/scheduler/triggers/every-hour'
import everyMonth from '@/apps/scheduler/triggers/every-month'
import everyWeek from '@/apps/scheduler/triggers/every-week'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { processFlow } from '../flow'

const FLOW_ID = 'fad50966-f810-43d0-a2c2-20759c611a82'
const OWNER_ID = '6f1c1c43-5d1e-4c55-9a4f-2d0f3b8e7a10'

// Objection reads these to build the flow-with-owner join.
const TABLE_COLUMNS = new Map([
  ['flows', ['id', 'name', 'active', 'config', 'user_id', 'deleted_at']],
  ['users', ['id', 'email']],
])

const FLOW_ROW = {
  id: FLOW_ID,
  name: 'Scheduled pipe',
  active: true,
  config: {},
  user_id: OWNER_ID,
  'user:id': OWNER_ID,
  'user:email': 'owner@example.com',
}

describe(processFlow, () => {
  let modelQueries: QueryRecording
  let triggerKey: string

  beforeEach(() => {
    modelQueries = recordModelQueries(({ statement, bindings }) => {
      if (statement.startsWith('select * from information_schema.columns')) {
        const columns = TABLE_COLUMNS.get(String(bindings[0])) ?? []

        return { rows: columns.map((column_name) => ({ column_name })) }
      }

      if (statement.includes(' from flows left join ')) {
        return { rows: bindings.includes(FLOW_ID) ? [FLOW_ROW] : [] }
      }

      if (statement.startsWith('select flows.* from flows')) {
        return { rows: bindings.includes(FLOW_ID) ? [FLOW_ROW] : [] }
      }

      // The pipe has not run before.
      if (
        statement.startsWith('select internal_id from executions') &&
        bindings.includes(FLOW_ID)
      ) {
        return { rows: [] }
      }

      if (!statement.startsWith('select steps.* from steps')) {
        return
      }

      if (bindings.includes('trigger')) {
        return {
          rows: [
            {
              id: 'trigger-step-id',
              flow_id: FLOW_ID,
              type: 'trigger',
              app_key: 'scheduler',
              key: triggerKey,
              position: 1,
              parameters: {
                triggersOnWeekend: true,
                hour: 9,
                weekday: 1,
                day: 1,
              },
              config: {},
            },
          ],
        }
      }

      // The trigger is the pipe's only step.
      return { rows: [] }
    })
  })

  afterEach(() => {
    modelQueries.restore()
  })

  it.each<IRawTrigger>([everyHour, everyDay, everyWeek, everyMonth])(
    'runs the $key scheduler trigger as a method of its trigger',
    async (trigger) => {
      triggerKey = trigger.key

      const output = await processFlow({ flowId: FLOW_ID })

      expect(output).toStrictEqual({ data: [expect.anything()] })
    },
  )
})
