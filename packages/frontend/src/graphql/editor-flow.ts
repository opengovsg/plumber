import { z } from 'zod'

import type { GetFlowQuery } from '@/graphql/__generated__/graphql'

/**
 * The flow and steps exactly as GET_FLOW delivers them to the editor.
 *
 * IMPORTANT: these differ from the shared IFlow and IStep, which describe the
 * backend's database rows. GraphQL sends every selected field, so an unset
 * value arrives as null rather than missing, and unselected fields never arrive.
 */
const jsonObjectSchema = z.record(z.string(), z.json())

const collabRoleSchema = z.enum(['owner', 'editor', 'viewer'])

const editorStepConfigSchema = z.object({
  stepName: z.string().nullable(),
  endStepId: z.string().nullable(),
  templateConfig: z
    .object({
      appEventKey: z.string().nullable(),
      customTemplate: z.string().nullable(),
    })
    .nullable(),
  approval: z
    .object({ branch: z.literal('reject'), stepId: z.string() })
    .nullable(),
})

const editorStepSchema = z.object({
  id: z.string(),
  type: z.enum(['action', 'trigger']),
  key: z.string().nullable(),
  appKey: z.string().nullable(),
  iconUrl: z.string().nullable(),
  webhookUrl: z.string().nullable(),
  status: z.string(),
  position: z.number().int(),
  createdAt: z.string(),
  flowId: z.string(),
  // Older steps can store null parameters: the JSONB migration added a default but no backfill.
  parameters: jsonObjectSchema.nullable().transform((value) => value ?? {}),
  connection: z
    .object({
      id: z.string(),
      verified: z.boolean().nullable(),
      generation: z.string().nullable(),
      createdAt: z.string().nullable(),
      formattedData: z
        .object({
          screenName: z.string().nullable(),
          env: z.string().nullable(),
        })
        .nullable(),
      environment: z.object({ id: z.string() }).nullable(),
    })
    .nullable(),
  config: editorStepConfigSchema,
})

const editorFlowSchema = z.object({
  id: z.string(),
  name: z.string(),
  active: z.boolean(),
  updatedAt: z.string(),
  role: collabRoleSchema,
  steps: z.array(editorStepSchema),
  config: z
    .object({
      errorConfig: z
        .object({
          notificationFrequency: z.enum(['once_per_day', 'always']),
          notificationRecipients: z.array(z.enum(['editor', 'viewer'])),
        })
        .nullable(),
      templateConfig: z
        .object({
          templateId: z.string(),
          formId: z.string().nullable(),
          tileId: z.string().nullable(),
        })
        .nullable(),
      attachments: z
        .array(
          z.object({
            name: z.string(),
            displayedValue: z.string(),
            value: z.string(),
            size: z.number(),
            updatedAt: z.string(),
          }),
        )
        .nullable(),
      aiBuilderConfig: z.object({ traceId: z.string() }).nullable(),
    })
    .nullable(),
  pendingTransfer: z
    .object({
      id: z.string(),
      newOwner: z.object({ id: z.string(), email: z.string() }),
    })
    .nullable(),
  template: z
    .object({
      demoVideoDetails: z
        .object({ url: z.string(), title: z.string() })
        .nullable(),
    })
    .nullable(),
  collaborators: z.array(
    z.object({ email: z.string(), role: collabRoleSchema }),
  ),
})

export type EditorStepConfig = z.infer<typeof editorStepConfigSchema>

export type EditorStep = z.infer<typeof editorStepSchema>

export type EditorFlow = z.infer<typeof editorFlowSchema>

// Throws on a shape the backend should never send, so the editor never runs on a flow it cannot trust.
export const parseEditorFlow = (
  flow: NonNullable<GetFlowQuery['getFlow']>,
): EditorFlow => editorFlowSchema.parse(flow)
