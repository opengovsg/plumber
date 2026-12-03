import type { BeforeSendFn } from 'posthog-js'
import { matchPath } from 'react-router-dom'

import * as URLS from '@/config/urls'

type StepContext = {
  step_id: string
  step_app_key?: string
  step_action_key?: string
}

// Both GET_FLOW steps (null when unset) and shared IStep rows (missing when unset) fit.
export interface StepIdentity {
  id: string
  appKey?: string | null
  key?: string | null
}

type AiBuilderContext = {
  is_ai_builder_flow: true
  is_first_edit: boolean
}

// Kept in memory instead of posthog.register, which persists to storage and
// leaks a stale pipe onto the next session's events on other pages.
let flowContext: { flow_id: string } | null = null
let stepContext: StepContext | null = null
let aiBuilderContext: AiBuilderContext | null = null

export const setEditorEventFlow = (flowId: string): void => {
  flowContext = { flow_id: flowId }
}

export const clearEditorEventFlow = (): void => {
  flowContext = null
}

export const setEditorEventStep = (step: StepIdentity): void => {
  stepContext = {
    step_id: step.id,
    step_app_key: step.appKey ?? undefined,
    step_action_key: step.key ?? undefined,
  }
}

export const clearEditorEventStep = (): void => {
  stepContext = null
}

export const setAiBuilderEventFlow = (isFirstEdit: boolean): void => {
  aiBuilderContext = { is_ai_builder_flow: true, is_first_edit: isFirstEdit }
}

export const clearAiBuilderEventFlow = (): void => {
  aiBuilderContext = null
}

// An event about a step the user acted on names it, so the open drawer's step does not stand in.
export const getStepEventProperties = (step: StepIdentity): StepContext => ({
  step_id: step.id,
  step_app_key: step.appKey ?? undefined,
  step_action_key: step.key ?? undefined,
})

// PostHog autocapture turns each `data-ph-capture-attribute-<name>` on the
// clicked element or its ancestors into a `<name>` event property.
export const getStepCaptureAttributes = (
  step: StepIdentity,
): Record<string, string | undefined> =>
  Object.fromEntries(
    Object.entries(getStepEventProperties(step)).map(([name, value]) => [
      `data-ph-capture-attribute-${name}`,
      value,
    ]),
  )

const fillMissing = (
  properties: Record<string, unknown>,
  context: Record<string, unknown> | null,
): void => {
  if (!context) {
    return
  }

  for (const [key, value] of Object.entries(context)) {
    if (value !== undefined && properties[key] === undefined) {
      properties[key] = value
    }
  }
}

// The canvas comes first. The rest are settings pages such as /share.
const EDITOR_PAGES = [
  URLS.FLOW_EDITOR,
  URLS.FLOW_EDITOR_NOTIFICATIONS,
  URLS.FLOW_EDITOR_SHARE,
  URLS.FLOW_EDITOR_CONNECTIONS,
  URLS.FLOW_EDITOR_TRANSFERS,
].map((page) => page(':flowId'))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// React Router decodes each segment before matching, so an encoded pipe ID still opens the editor.
const decodePath = (pathname: string): string =>
  pathname
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment).replace(/\//g, '%2F')
      } catch {
        return segment
      }
    })
    .join('/')

// An uppercase pipe ID in the URL opens the same pipe, but the editor sets the lowercase ID the API returns.
const readEditorPath = (
  pathname: unknown,
): { flowId: string; isCanvas: boolean } | null => {
  if (typeof pathname !== 'string') {
    return null
  }

  const decoded = decodePath(pathname)

  for (const [index, page] of EDITOR_PAGES.entries()) {
    const flowId = matchPath(page, decoded)?.params.flowId

    if (flowId && UUID.test(flowId)) {
      return { flowId: flowId.toLowerCase(), isCanvas: index === 0 }
    }
  }

  return null
}

export const addEditorEventContext: BeforeSendFn = (event) => {
  // IMPORTANT: posthog drops the event if this throws.
  try {
    // Super properties skip replay snapshots too.
    if (!event || event.event === '$snapshot') {
      return event
    }

    const properties: Record<string, unknown> = { ...event.properties }

    const path = readEditorPath(
      properties.$pathname ?? window.location.pathname,
    )

    if (!path) {
      return event
    }

    if (properties.flow_id === undefined) {
      properties.flow_id = path.flowId
    }

    // IMPORTANT: posthog captures a navigation's $pageview before React effects run, so context set for another page is stale.
    // An event that names another pipe, such as a delete that finished after the user moved on, keeps none of this pipe's context.
    if (
      path.isCanvas &&
      flowContext?.flow_id === path.flowId &&
      properties.flow_id === path.flowId
    ) {
      // A step card click names its own step, which may not be the open one.
      if (
        properties.step_id === undefined ||
        properties.step_id === stepContext?.step_id
      ) {
        fillMissing(properties, stepContext)
      }

      fillMissing(properties, aiBuilderContext)
    }

    return { ...event, properties }
  } catch {
    return event
  }
}
