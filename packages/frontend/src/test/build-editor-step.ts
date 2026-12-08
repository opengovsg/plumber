import type { EditorStep, EditorStepConfig } from '@/graphql/editor-flow'

export type EditorStepFields = Partial<Omit<EditorStep, 'config'>> & {
  config?: Partial<EditorStepConfig>
}

// GET_FLOW sends every selected field, so an unset value is null in the default step.
export const buildEditorStep = (fields: EditorStepFields = {}): EditorStep => {
  const { config, ...rest } = fields

  return {
    id: 'step-id',
    type: 'action',
    key: null,
    appKey: null,
    iconUrl: null,
    webhookUrl: null,
    status: 'incomplete',
    position: 1,
    createdAt: '1796270706000',
    flowId: 'flow-id',
    parameters: {},
    connection: null,
    ...rest,
    config: {
      stepName: null,
      endStepId: null,
      templateConfig: null,
      approval: null,
      ...config,
    },
  }
}
