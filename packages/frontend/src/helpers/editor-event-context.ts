import type { IStep } from '@plumber/types'
import type { BeforeSendFn } from 'posthog-js'

type StepContext = {
  step_id: string
  step_app_key?: string
  step_action_key?: string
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

export function setEditorEventFlow(flowId: string): void {
  flowContext = { flow_id: flowId }
}

export function clearEditorEventFlow(): void {
  flowContext = null
}

export function setEditorEventStep(
  step: Pick<IStep, 'id' | 'appKey' | 'key'>,
): void {
  stepContext = {
    step_id: step.id,
    step_app_key: step.appKey ?? undefined,
    step_action_key: step.key ?? undefined,
  }
}

export function clearEditorEventStep(): void {
  stepContext = null
}

export function setAiBuilderEventFlow(isFirstEdit: boolean): void {
  aiBuilderContext = { is_ai_builder_flow: true, is_first_edit: isFirstEdit }
}

export function clearAiBuilderEventFlow(): void {
  aiBuilderContext = null
}

// An event about a step the user acted on names it, so the open drawer's step does not stand in.
export function getStepEventProperties(
  step: Pick<IStep, 'id' | 'appKey' | 'key'>,
): StepContext {
  return {
    step_id: step.id,
    step_app_key: step.appKey ?? undefined,
    step_action_key: step.key ?? undefined,
  }
}

// PostHog autocapture turns each `data-ph-capture-attribute-<name>` on the
// clicked element or its ancestors into a `<name>` event property.
export function getStepCaptureAttributes(
  step: Pick<IStep, 'id' | 'appKey' | 'key'>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(getStepEventProperties(step)).map(([name, value]) => [
      `data-ph-capture-attribute-${name}`,
      value,
    ]),
  )
}

function fillMissing(
  properties: Record<string, unknown>,
  context: Record<string, unknown> | null,
): void {
  if (!context) {
    return
  }
  for (const [key, value] of Object.entries(context)) {
    if (value !== undefined && properties[key] === undefined) {
      properties[key] = value
    }
  }
}

const EDITOR_PATH =
  /^\/editor\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/[^/]+)?\/?$/i

// The canvas is the pipe page itself, not a settings page such as /share.
// An uppercase pipe ID in the URL opens the same pipe, but the editor sets the lowercase ID the API returns.
function readEditorPath(
  pathname: unknown,
): { flowId: string; isCanvas: boolean } | null {
  const match = typeof pathname === 'string' ? EDITOR_PATH.exec(pathname) : null
  return match
    ? { flowId: match[1].toLowerCase(), isCanvas: match[2] === undefined }
    : null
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
