import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import User from '@/models/user'
import { processAction } from '@/services/action'
import { spyOnLogger } from '@/test/spy-on-logger'

import { DISALLOWED_IP_RESOLVED_ERROR } from '../../common/constants'

const INTERNAL_SECRET = 'internal-secret'

// Stands in for IMDS or a loopback-only service.
describe('custom-api http request SSRF', () => {
  let server: Server
  let port: number
  let hits: string[]

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? '')
      res.setHeader('content-type', 'text/plain')
      res.end(INTERNAL_SECRET)
    })
    // '::' is dual-stack, so IPv4-mapped IPv6 addresses also reach this server.
    await new Promise<void>((resolve) => server.listen(0, '::', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  beforeEach(() => {
    hits = []
    spyOnLogger()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const runHttpRequestStep = async ({
    url,
  }: {
    url: string
  }): Promise<ExecutionStep> => {
    const user = await User.query().findOne({ email: 'tester@open.gov.sg' })

    const flow = await Flow.query().insertGraphAndFetch({
      userId: user!.id,
      name: 'ssrf-flow',
      steps: [
        {
          appKey: 'webhook',
          key: 'catchRawWebhook',
          type: 'trigger',
          position: 1,
          status: 'completed',
        },
        {
          appKey: 'custom-api',
          key: 'httpRequest',
          type: 'action',
          position: 2,
          status: 'completed',
          parameters: { method: 'GET', url, customHeaders: [], data: '' },
        },
      ],
    })

    const [trigger, action] = flow.steps

    const execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: false,
    })

    await ExecutionStep.query().insert({
      executionId: execution.id,
      stepId: trigger.id,
      status: 'success',
      dataOut: {},
    })

    const { executionStep } = await processAction({
      flowId: flow.id,
      stepId: action.id,
      executionId: execution.id,
    })

    return executionStep
  }

  const expectBlocked = (executionStep: ExecutionStep) => {
    expect(hits).toStrictEqual([])
    expect(executionStep.status).toBe('failure')
    expect(JSON.stringify(executionStep.errorDetails)).toContain(
      DISALLOWED_IP_RESOLVED_ERROR,
    )
    expect(JSON.stringify(executionStep.dataOut ?? {})).not.toContain(
      INTERNAL_SECRET,
    )
  }

  it('blocks IPv4 loopback literal', async () => {
    expectBlocked(
      await runHttpRequestStep({ url: `http://127.0.0.1:${port}/secret` }),
    )
  })

  it.each(['[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]'])(
    'blocks IPv6 loopback literal %s',
    async (host) => {
      expectBlocked(
        await runHttpRequestStep({ url: `http://${host}:${port}/secret` }),
      )
    },
  )

  it('blocks IPv6 loopback literal substituted from trigger data', async () => {
    const user = await User.query().findOne({ email: 'tester@open.gov.sg' })

    const flow = await Flow.query().insertGraphAndFetch({
      userId: user!.id,
      name: 'ssrf-flow-variable',
      steps: [
        {
          appKey: 'webhook',
          key: 'catchRawWebhook',
          type: 'trigger',
          position: 1,
          status: 'completed',
        },
      ],
    })

    const [trigger] = flow.steps

    const action = await flow.$relatedQuery('steps').insertAndFetch({
      appKey: 'custom-api',
      key: 'httpRequest',
      type: 'action',
      position: 2,
      status: 'completed',
      parameters: {
        method: 'GET',
        url: `{{step.${trigger.id}.target}}`,
        customHeaders: [],
        data: '',
      },
    })

    const execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: false,
    })

    await ExecutionStep.query().insert({
      executionId: execution.id,
      stepId: trigger.id,
      status: 'success',
      dataOut: { target: `http://[::1]:${port}/secret` },
    })

    const { executionStep } = await processAction({
      flowId: flow.id,
      stepId: action.id,
      executionId: execution.id,
    })

    expectBlocked(executionStep)
  })
})
