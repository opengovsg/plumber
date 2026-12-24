import { randomUUID } from 'node:crypto'

import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import { getApiBaseUrl, getSdk } from '@/apps/formsg/common/form-env'
import appConfig from '@/config/app'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import Step from '@/models/step'
import User from '@/models/user'
import { server } from '@/test/msw/server'

import { createFlowWithStepsService } from '../create-flow-with-steps'
import { registerConnectionService } from '../register-connection'

const FORM_ID = 'abc123abc123abc123abc123'
const FORMSG_API_BASE_URL = getApiBaseUrl('prod')

describe(registerConnectionService, () => {
  let user: User
  let flowId: string
  let triggerStepId: string
  let connection: Connection
  let webhookSettingsRequests: unknown[]

  const answerWebhookSettings = (status: number) =>
    server.use(
      http.patch(
        `${FORMSG_API_BASE_URL}/public/v1/admin/forms/${FORM_ID}/settings`,
        async ({ request }) => {
          webhookSettingsRequests.push(await request.json())

          return HttpResponse.json({}, { status })
        },
      ),
    )

  beforeEach(async () => {
    const { publicKey, secretKey } = getSdk('prod').crypto.generate()
    webhookSettingsRequests = []
    server.use(
      http.get(`${FORMSG_API_BASE_URL}/v3/forms/${FORM_ID}`, () =>
        HttpResponse.json({ form: { title: 'Test form', publicKey } }),
      ),
    )
    answerWebhookSettings(200)

    user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `register-conn-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Register Test Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
      ],
      traceId: 'trace-register',
    })

    flowId = flow.id
    triggerStepId = flow.steps[0].id

    connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'formsg',
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: {
        formId: `https://form.gov.sg/${FORM_ID}`,
        privateKey: secretKey,
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers connection and persists connectionId on the step', async () => {
    const result = await registerConnectionService(
      user,
      triggerStepId,
      connection.id,
    )

    expect(result.registered).toBe(true)
    expect(webhookSettingsRequests).toStrictEqual([
      {
        webhook: {
          url: `${appConfig.webhookUrl}/webhooks/${flowId}`,
          isRetryEnabled: true,
        },
        userEmail: user.email,
      },
    ])

    const updatedStep = await Step.query().findById(triggerStepId)
    expect(updatedStep?.connectionId).toBe(connection.id)
  })

  it('throws when isStillVerified returns false and does not write connectionId', async () => {
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- FormSG never reports false, but the IAuth contract allows it
    vi.spyOn(apps.formsg.auth!, 'isStillVerified').mockResolvedValue(false)

    await expect(
      registerConnectionService(user, triggerStepId, connection.id),
    ).rejects.toThrow('Connection is not verified')

    const updatedStep = await Step.query().findById(triggerStepId)
    expect(updatedStep?.connectionId).toBeNull()
  })

  it('throws when registerConnection throws and does not write connectionId', async () => {
    answerWebhookSettings(403)

    await expect(
      registerConnectionService(user, triggerStepId, connection.id),
    ).rejects.toThrow("We couldn't connect your form")

    const updatedStep = await Step.query().findById(triggerStepId)
    expect(updatedStep?.connectionId).toBeNull()
  })

  it('throws when connection app does not match step app', async () => {
    const wrongConnection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'slack',
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: {},
    })

    await expect(
      registerConnectionService(user, triggerStepId, wrongConnection.id),
    ).rejects.toThrow('Connection app does not match step app')

    const updatedStep = await Step.query().findById(triggerStepId)
    expect(updatedStep?.connectionId).toBeNull()
    expect(webhookSettingsRequests).toStrictEqual([])
  })

  it('throws when the user is not an editor on the flow and does not call registerConnection', async () => {
    const nonEditor = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `non-editor-${randomUUID()}@example.com`,
    })

    await expect(
      registerConnectionService(nonEditor, triggerStepId, connection.id),
    ).rejects.toThrow('Step not found')

    expect(webhookSettingsRequests).toStrictEqual([])
  })

  it('rejects an app without registration support before the published-pipe error', async () => {
    const auth = apps.formsg.auth as {
      connectionRegistrationType?: 'per-step' | 'global'
    }

    const originalType = auth.connectionRegistrationType
    auth.connectionRegistrationType = undefined
    const isStillVerified = vi.spyOn(apps.formsg.auth!, 'isStillVerified')

    const step = await Step.query().findById(triggerStepId)
    await Flow.knex().table('flows').where('id', step?.flowId).update({
      active: true,
    })

    try {
      await expect(
        registerConnectionService(user, triggerStepId, connection.id),
      ).rejects.toThrow('App does not support connection registration')
    } finally {
      auth.connectionRegistrationType = originalType
    }

    expect(isStillVerified).not.toHaveBeenCalled()
    expect(webhookSettingsRequests).toStrictEqual([])
    const updatedStep = await Step.query().findById(triggerStepId)
    expect(updatedStep?.connectionId).toBeNull()
  })

  it('throws when the pipe is published and does not register', async () => {
    const step = await Step.query().findById(triggerStepId)
    await Flow.knex().table('flows').where('id', step?.flowId).update({
      active: true,
    })

    await expect(
      registerConnectionService(user, triggerStepId, connection.id),
    ).rejects.toThrow(
      'This pipe is published. Ask the user to unpublish it before making changes.',
    )

    expect(webhookSettingsRequests).toStrictEqual([])
    const updatedStep = await Step.query().findById(triggerStepId)
    expect(updatedStep?.connectionId).toBeNull()
  })
})
