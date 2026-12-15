import type { IGlobalVariable } from '@plumber/types'

export const getTemplateData = async ($: IGlobalVariable) =>
  await $.http.get('/v1/templates/:templateId', {
    urlPathParams: {
      templateId: $.step.parameters.templateId,
    },
  })
