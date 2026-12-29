import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TEMPLATES } from '@/db/storage'
import createTemplateFromFlow from '@/graphql/mutations/create-template-from-flow'
import getTemplates from '@/graphql/queries/get-templates'
import { createFlowFromTemplate } from '@/helpers/flow-templates'
import { getStepVersion } from '@/helpers/get-step-version'
import Flow from '@/models/flow'
import Step from '@/models/step'
import Template from '@/models/template'
import User from '@/models/user'
import Context from '@/types/express/context'

// Fixture Postman steps sit at the latest version, like newly created steps.
const POSTMAN_STEP_VERSION = getStepVersion('postman', 'sendTransactionalEmail')

vi.mock('@/helpers/plumpro', () => ({ isPlumPro: async () => true }))

describe('createTemplateFromFlow', () => {
  let owner: User
  let context: Context

  beforeEach(async () => {
    await Step.query().delete()
    await Template.query().delete()
    await Flow.query().delete()

    owner = await User.query()
      .findOne({ email: 'tester@open.gov.sg' })
      .throwIfNotFound()
    context = {
      req: null,
      currentUser: owner,
      res: null,
      isAdminOperation: false,
    } as unknown as Context
  })

  it('saves the template and its steps without step variables', async () => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Source Flow',
      updatedBy: owner.id,
    })

    const trigger = await flow.$relatedQuery('steps').insertAndFetch({
      key: 'newSubmission',
      appKey: 'formsg',
      type: 'trigger',
      position: 1,
      parameters: {},
    })

    await flow.$relatedQuery('steps').insert({
      key: 'sendTransactionalEmail',
      appKey: 'postman',
      type: 'action',
      position: 2,
      parameters: { body: `Hi {{step.${trigger.id}.fields.a.answer}}` },
      version: POSTMAN_STEP_VERSION,
    })

    const result = await createTemplateFromFlow(
      {},
      { input: { flowId: flow.id } },
      context,
    )

    const template = await Template.query()
      .findById(result.id)
      .withGraphFetched({ templateSteps: true })
      .throwIfNotFound()

    expect(template).toMatchObject({
      name: 'Source Flow',
      description: '',
      userId: owner.id,
    })
    expect(template.templateSteps.map(({ data }) => data)).toStrictEqual([
      {
        position: 1,
        appKey: 'formsg',
        eventKey: 'newSubmission',
        config: {},
        parameters: {},
      },
      {
        position: 2,
        appKey: 'postman',
        eventKey: 'sendTransactionalEmail',
        config: {},
        parameters: { body: 'Hi ' },
      },
    ])
  })

  it('keeps a legacy Postman step on individual sends', async () => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Legacy Flow',
      updatedBy: owner.id,
    })

    await flow.$relatedQuery('steps').insert({
      key: 'newSubmission',
      appKey: 'formsg',
      type: 'trigger',
      position: 1,
      parameters: {},
    })
    // Version 1 is a step saved before the send mode toggle existed.
    await flow.$relatedQuery('steps').insert({
      key: 'sendTransactionalEmail',
      appKey: 'postman',
      type: 'action',
      position: 2,
      parameters: {},
      version: 1,
    })

    const result = await createTemplateFromFlow(
      {},
      { input: { flowId: flow.id } },
      context,
    )

    const template = await Template.query()
      .findById(result.id)
      .withGraphFetched({ templateSteps: true })
      .throwIfNotFound()

    const postmanStep = template.templateSteps.find(
      ({ data }) => data.appKey === 'postman',
    )

    expect(postmanStep?.data.parameters).toStrictEqual({
      sendMode: 'individual',
    })
  })

  const seedTemplate = async (): Promise<{ templateId: string }> => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Source Flow',
      updatedBy: owner.id,
    })

    const trigger = await flow.$relatedQuery('steps').insertAndFetch({
      key: 'newSubmission',
      appKey: 'formsg',
      type: 'trigger',
      position: 1,
      parameters: {},
    })

    await flow.$relatedQuery('steps').insert({
      key: 'sendTransactionalEmail',
      appKey: 'postman',
      type: 'action',
      position: 2,
      parameters: { body: `Hi {{step.${trigger.id}.fields.a.answer}}` },
      version: POSTMAN_STEP_VERSION,
    })

    const { id } = await createTemplateFromFlow(
      {},
      { input: { flowId: flow.id } },
      context,
    )

    return { templateId: id }
  }

  it('saves edited template metadata without renaming the source pipe', async () => {
    const flow = await owner
      .$relatedQuery('flows')
      .insert({ name: 'Source pipe' })

    const result = await createTemplateFromFlow(
      {},
      {
        input: {
          flowId: flow.id,
          name: ' Edited title ',
          description: ' Edited description ',
        },
      },
      context,
    )

    expect(result).toMatchObject({
      name: 'Edited title',
      description: 'Edited description',
    })
    expect(await Template.query().findById(result.id)).toMatchObject({
      name: 'Edited title',
      description: 'Edited description',
    })
    expect((await flow.$query()).name).toBe('Source pipe')
  })

  it('lists the user template before the built-in templates', async () => {
    const { templateId } = await seedTemplate()

    const templates = await getTemplates({}, {}, context)

    expect(templates.map((template) => template.id)).toStrictEqual([
      templateId,
      ...TEMPLATES.map((template) => template.id),
    ])
  })

  it('excludes user templates from tagged queries', async () => {
    const { templateId } = await seedTemplate()

    const templates = await getTemplates({}, { tag: 'demo' }, context)

    expect(templates.map((template) => template.id)).not.toContain(templateId)
  })

  it('creates a flow from a user template', async () => {
    const { templateId } = await seedTemplate()

    const newFlow = await createFlowFromTemplate(templateId, owner)

    const steps = await newFlow.$relatedQuery('steps').orderBy('position')
    expect(newFlow.name).toBe('Source Flow')
    expect(steps.map((step) => step.key)).toStrictEqual([
      'newSubmission',
      'sendTransactionalEmail',
    ])
    expect(steps[1].parameters).toStrictEqual({ body: 'Hi ' })
  })

  it('injects template step config alongside generated template guidance', async () => {
    const { templateId } = await seedTemplate()

    const templateStep = await Template.relatedQuery('templateSteps')
      .for(templateId)
      .whereRaw("(data->>'position')::int = ?", [2])
      .first()
      .throwIfNotFound()

    await templateStep.$query().patch({
      data: {
        ...templateStep.data,
        config: {
          stepName: 'Notify user',
          adminOverride: { customApiTimeout: 60000 },
        },
      },
    })

    const flow = await createFlowFromTemplate(templateId, owner)

    const step = await flow
      .$relatedQuery('steps')
      .findOne({ position: 2 })
      .throwIfNotFound()

    expect(step.config).toStrictEqual({
      stepName: 'Notify user',
      adminOverride: { customApiTimeout: 60000 },
      templateConfig: { appEventKey: 'postman_sendTransactionalEmail' },
    })
  })

  it('stores template steps outside the steps table', async () => {
    await seedTemplate()

    const stepsWithoutFlow = await Step.query().whereNull('flow_id')

    expect(stepsWithoutFlow).toStrictEqual([])
  })

  it('saves a template with no steps for an empty flow', async () => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Empty Flow',
      updatedBy: owner.id,
    })

    const result = await createTemplateFromFlow(
      {},
      { input: { flowId: flow.id } },
      context,
    )

    const template = await Template.query()
      .findById(result.id)
      .withGraphFetched({ templateSteps: true })
      .throwIfNotFound()

    expect(template.templateSteps).toStrictEqual([])
  })

  it('creates a flow from a template with an action of an app that also has triggers', async () => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'GatherSG Flow',
      updatedBy: owner.id,
    })

    await flow.$relatedQuery('steps').insert([
      {
        key: 'newInstantWorkflow',
        appKey: 'gathersg',
        type: 'trigger',
        position: 1,
        parameters: {},
      },
      {
        key: 'createCase',
        appKey: 'gathersg',
        type: 'action',
        position: 2,
        parameters: {},
      },
    ])

    const { id: templateId } = await createTemplateFromFlow(
      {},
      { input: { flowId: flow.id } },
      context,
    )

    const newFlow = await createFlowFromTemplate(templateId, owner)

    const steps = await newFlow.$relatedQuery('steps').orderBy('position')
    expect(steps.map(({ type, key }) => ({ type, key }))).toStrictEqual([
      { type: 'trigger', key: 'newInstantWorkflow' },
      { type: 'action', key: 'createCase' },
    ])
  })

  it.each(TEMPLATES.map((template) => [template.name, template.id]))(
    'creates a flow from the built-in "%s" template',
    async (_name, templateId) => {
      await expect(
        createFlowFromTemplate(templateId, owner),
      ).resolves.toBeDefined()
    },
  )

  it('rejects a trigger key at an action position', async () => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Bad Flow',
      updatedBy: owner.id,
    })

    await flow.$relatedQuery('steps').insert([
      {
        key: 'newSubmission',
        appKey: 'formsg',
        type: 'trigger',
        position: 1,
        parameters: {},
      },
      {
        key: 'newSubmission',
        appKey: 'formsg',
        type: 'action',
        position: 2,
        parameters: {},
      },
    ])

    const { id: templateId } = await createTemplateFromFlow(
      {},
      { input: { flowId: flow.id } },
      context,
    )

    await expect(createFlowFromTemplate(templateId, owner)).rejects.toThrow(
      'Invalid event key for Bad Flow template at step 2',
    )
  })

  it.each([
    [
      'a block that ends before it starts',
      (triggerId: string) => ({ endStepId: triggerId }),
      'toolbox',
      'ifThen',
    ],
    [
      'a rejection branch owned by a non-MRF step',
      (triggerId: string) => ({
        approval: { branch: 'reject' as const, stepId: triggerId },
      }),
      'postman',
      'sendTransactionalEmail',
    ],
  ])('rejects a pipe with %s', async (_name, config, appKey, key) => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Bad Topology',
      updatedBy: owner.id,
    })

    const trigger = await flow.$relatedQuery('steps').insertAndFetch({
      key: 'newSubmission',
      appKey: 'formsg',
      type: 'trigger',
      position: 1,
      parameters: {},
    })

    await flow.$relatedQuery('steps').insert({
      key,
      appKey,
      type: 'action',
      position: 2,
      parameters: {},
      config: config(trigger.id),
    })

    await expect(
      createTemplateFromFlow({}, { input: { flowId: flow.id } }, context),
    ).rejects.toThrow('cannot be saved as a template')
    expect(await Template.query().resultSize()).toBe(0)
  })

  it('leaves the source flow steps untouched', async () => {
    const flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Source Flow',
      updatedBy: owner.id,
    })

    await flow.$relatedQuery('steps').insert({
      key: 'newSubmission',
      appKey: 'formsg',
      type: 'trigger',
      position: 1,
      parameters: {},
    })

    await createTemplateFromFlow({}, { input: { flowId: flow.id } }, context)

    expect(await flow.$relatedQuery('steps').resultSize()).toBe(1)
  })
})
