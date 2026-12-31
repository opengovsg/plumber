import { beforeEach, describe, expect, it } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import { UserFacingError } from '@/errors/user-facing-error'
import createStep from '@/graphql/mutations/create-step'
import duplicateBranch from '@/graphql/mutations/duplicate-branch'
import executeStep from '@/graphql/mutations/execute-step'
import updateStep from '@/graphql/mutations/update-step'
import { getAiChatErrorMessage } from '@/helpers/ai/get-ai-chat-error-message'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import TableCollaborator from '@/models/table-collaborators'
import TableMetadata from '@/models/table-metadata'
import { getTableOperations } from '@/models/tiles/factory'
import { createTable } from '@/models/tiles/pg/table-functions'
import User from '@/models/user'
import { executeStepService } from '@/services/mcp/execute-step'
import { updateStepParametersService } from '@/services/mcp/update-step-parameters'
import testStep from '@/services/test-step'
import Context from '@/types/express/context'

import { generateMockCollaborator, generateMockUser } from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

/**
 * BUSINESS-CRITICAL TESTS. This file pins down the rule:
 *
 *   A user can only point a Tiles step at, or run a Tiles step against, a
 *   Tile they own or edit.
 *
 * Relaxing this rule is a security vulnerability: a pipe editor could read and
 * write rows in any Tile the pipe owner can edit. STOP and confirm with the
 * user before loosening or deleting an assertion below.
 */

describe('Tiles step access', () => {
  let context: Context
  let owner: User
  let editor: User
  let flow: Flow
  let trigger: Step
  let ownerOnlyTile: TableMetadata
  let sharedTile: TableMetadata

  const flowInput = () => ({
    id: flow.id,
    updatedAt: new Date(flow.updatedAt).getTime().toString(),
  })

  const tilesStepInput = (tableId: string) => ({
    appKey: 'tiles',
    key: 'findMultipleRows',
    parameters: { tableId },
  })

  const stepPositions = () =>
    flow.$relatedQuery('steps').select('id', 'position').orderBy('position')

  beforeEach(async () => {
    context = await generateMockContext()
    owner = context.currentUser
    editor = await generateMockUser('editor')

    flow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Test Flow',
      updatedBy: owner.id,
    })
    await generateMockCollaborator(flow.id, editor.id, owner.id, 'editor')
    trigger = await flow.$relatedQuery('steps').insertAndFetch({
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
      parameters: {},
    })

    ownerOnlyTile = await owner
      .$relatedQuery('tables')
      .insert({ name: 'Owner only', role: 'owner', db: 'pg' })
    sharedTile = await owner
      .$relatedQuery('tables')
      .insert({ name: 'Shared', role: 'owner', db: 'pg' })
    await TableCollaborator.query().insert({
      userId: editor.id,
      tableId: sharedTile.id,
      role: 'editor',
    })

    context.currentUser = editor
  })

  describe('createStep', () => {
    it('rejects a Tile the editor cannot edit and leaves the steps unchanged', async () => {
      const stepsBefore = await stepPositions()

      await expect(
        createStep(
          {},
          {
            input: {
              flow: flowInput(),
              previousStep: { id: trigger.id },
              ...tilesStepInput(ownerOnlyTile.id),
            },
          },
          context,
        ),
      ).rejects.toThrow(ForbiddenError)

      expect(await stepPositions()).toStrictEqual(stepsBefore)
    })

    it('accepts a Tile the editor can edit', async () => {
      const step = await createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: trigger.id },
            ...tilesStepInput(sharedTile.id),
          },
        },
        context,
      )

      expect(step!.parameters).toStrictEqual({ tableId: sharedTile.id })
    })
  })

  describe('duplicateBranch', () => {
    it('rejects a Tile the editor cannot edit and leaves the steps unchanged', async () => {
      const stepsBefore = await stepPositions()

      await expect(
        duplicateBranch(
          {},
          {
            input: {
              flow: flowInput(),
              previousStep: { id: trigger.id },
              steps: [
                tilesStepInput(sharedTile.id),
                tilesStepInput(ownerOnlyTile.id),
              ],
            },
          },
          context,
        ),
      ).rejects.toThrow(ForbiddenError)

      expect(await stepPositions()).toStrictEqual(stepsBefore)
    })

    it('accepts a Tile the editor can edit', async () => {
      const result = await duplicateBranch(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: trigger.id },
            steps: [tilesStepInput(sharedTile.id)],
          },
        },
        context,
      )

      expect(result!.steps![0]!.parameters).toStrictEqual({
        tableId: sharedTile.id,
      })
    })
  })

  describe('updateStep', () => {
    let tilesStep: Step

    const saveTile = (tableId: string) =>
      updateStep(
        {},
        {
          input: {
            id: tilesStep.id,
            flow: flowInput(),
            connection: {},
            ...tilesStepInput(tableId),
          },
        },
        context,
      )

    beforeEach(async () => {
      tilesStep = await flow.$relatedQuery('steps').insertAndFetch({
        ...tilesStepInput(sharedTile.id),
        type: 'action',
        position: 3,
      })
    })

    it.each([
      ['has no role on', undefined],
      ['only views', 'viewer'],
    ] as const)(
      'rejects a Tile the editor %s and keeps the old Tile',
      async (_, role) => {
        if (role) {
          await TableCollaborator.query().insert({
            userId: editor.id,
            tableId: ownerOnlyTile.id,
            role,
          })
        }

        const rolesOnTile = () =>
          TableCollaborator.query()
            .select('user_id', 'role')
            .where({ table_id: ownerOnlyTile.id })
            .orderBy('user_id')

        const rolesBefore = await rolesOnTile()

        await expect(saveTile(ownerOnlyTile.id)).rejects.toThrow(ForbiddenError)

        expect((await tilesStep.$query()).parameters).toStrictEqual({
          tableId: sharedTile.id,
        })
        expect(await rolesOnTile()).toStrictEqual(rolesBefore)
      },
    )

    it('accepts a Tile the editor edits but does not own', async () => {
      await TableCollaborator.query().insert({
        userId: editor.id,
        tableId: ownerOnlyTile.id,
        role: 'editor',
      })

      await saveTile(ownerOnlyTile.id)

      expect((await tilesStep.$query()).parameters).toStrictEqual({
        tableId: ownerOnlyTile.id,
      })
    })

    it('accepts a Tile the editor owns', async () => {
      const editorTile = await editor
        .$relatedQuery('tables')
        .insert({ name: 'Editor owned', role: 'owner', db: 'pg' })

      await saveTile(editorTile.id)

      expect((await tilesStep.$query()).parameters).toStrictEqual({
        tableId: editorTile.id,
      })
    })
  })

  describe('MCP update_step_parameters', () => {
    let tilesStep: Step

    const updateParameters = (parameters: Record<string, unknown>) =>
      updateStepParametersService({
        user: editor,
        pipeId: flow.id,
        stepId: tilesStep.id,
        parameters,
      })

    beforeEach(async () => {
      tilesStep = await flow.$relatedQuery('steps').insertAndFetch({
        ...tilesStepInput(sharedTile.id),
        type: 'action',
        position: 3,
      })
    })

    it('rejects a Tile the editor cannot edit and keeps the old Tile', async () => {
      const error = await updateParameters({ tableId: ownerOnlyTile.id }).catch(
        (e: unknown) => e,
      )

      expect(error).toBeInstanceOf(UserFacingError)
      expect(getAiChatErrorMessage(error)).toBe(
        'You do not have permission to use this Tile in the step',
      )

      expect((await tilesStep.$query()).parameters).toStrictEqual({
        tableId: sharedTile.id,
      })
    })

    it('accepts a Tile the editor can edit', async () => {
      const editorTile = await editor
        .$relatedQuery('tables')
        .insert({ name: 'Editor owned', role: 'owner', db: 'pg' })

      const { step } = await updateParameters({ tableId: editorTile.id })

      expect(step.parameters).toStrictEqual({ tableId: editorTile.id })
    })

    it('rejects editing other fields of a step on a Tile the editor cannot edit', async () => {
      await tilesStep
        .$query()
        .patch({ parameters: { tableId: ownerOnlyTile.id } })

      await expect(
        updateParameters({ returnLastRowFirst: true }),
      ).rejects.toThrow(UserFacingError)

      expect((await tilesStep.$query()).parameters).toStrictEqual({
        tableId: ownerOnlyTile.id,
      })
    })
  })

  describe('test runs', () => {
    const insertTilesStep = async (tableId: string) => {
      await createTable(tableId, [])

      return flow.$relatedQuery('steps').insertAndFetch({
        appKey: 'tiles',
        key: 'createTileRow',
        type: 'action',
        position: 3,
        parameters: { tableId, rowData: [] },
      })
    }

    const runAs = (user: User, stepId: string) =>
      executeStep({}, { input: { stepId } }, { ...context, currentUser: user })

    const rowCount = (tableId: string) =>
      getTableOperations('pg').getTableRowCount({ tableId })

    it("rejects the editor and keeps the owner's test result", async () => {
      const step = await insertTilesStep(ownerOnlyTile.id)
      const ownerResult = await runAs(owner, step.id)
      expect(ownerResult.status).toBe('success')

      await expect(runAs(editor, step.id)).rejects.toThrow(ForbiddenError)

      expect(await ExecutionStep.query().findById(ownerResult.id)).toBeDefined()
      expect(await rowCount(ownerOnlyTile.id)).toBe(1)
    })

    it('rejects a user who only views the Tile', async () => {
      const step = await insertTilesStep(ownerOnlyTile.id)
      await TableCollaborator.query().insert({
        userId: editor.id,
        tableId: ownerOnlyTile.id,
        role: 'viewer',
      })

      await expect(runAs(editor, step.id)).rejects.toThrow(ForbiddenError)
      await expect(executeStepService(editor, step.id)).rejects.toThrow(
        UserFacingError,
      )

      expect(await rowCount(ownerOnlyTile.id)).toBe(0)
    })

    it("rejects the editor in the AI Builder and keeps the owner's test result", async () => {
      const step = await insertTilesStep(ownerOnlyTile.id)
      const ownerResult = await runAs(owner, step.id)

      await expect(executeStepService(editor, step.id)).rejects.toThrow(
        UserFacingError,
      )

      expect(await ExecutionStep.query().findById(ownerResult.id)).toBeDefined()
    })

    it('still fails in the action when a run skips the entry check', async () => {
      const step = await insertTilesStep(ownerOnlyTile.id)

      const { executionStep } = await testStep({
        stepId: step.id,
        loggedInUser: editor,
      })

      expect(executionStep.status).toBe('failure')
      expect(executionStep.errorDetails).toMatchObject({
        name: 'You do not have sufficient permissions for this tile',
        kind: 'config',
      })
      expect(await rowCount(ownerOnlyTile.id)).toBe(0)
    })

    it('succeeds when the editor can edit the Tile', async () => {
      const step = await insertTilesStep(sharedTile.id)

      expect((await runAs(editor, step.id)).status).toBe('success')
    })
  })
})
