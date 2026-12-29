import { z } from 'zod'

import apps from '@/apps'
import {
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
} from '@/apps/toolbox/common/constants'
import { isUserVisible } from '@/services/step-definition'

import { ifThenChildCountSchema, ifThenParametersSchema } from './actions.zod'

const getActiveApps = (restrictedAppKeys: string[] = []) =>
  Object.fromEntries(
    Object.entries(apps).filter(
      ([appKey]) => !restrictedAppKeys.includes(appKey),
    ),
  ) as typeof apps

type GeneratedStep<TBaseSchema extends z.ZodType> = z.output<TBaseSchema> & {
  appKey: string
  key: string
  parameters?: z.output<typeof ifThenParametersSchema>
  ifThenChildCount?: z.output<typeof ifThenChildCountSchema>
  isApproval?: boolean
}

/**
 * Generic schema generator for actions or triggers
 */
export const generateSchema = <TBaseSchema extends z.ZodObject>(
  baseSchema: TBaseSchema,
  schemaType: 'action' | 'trigger',
  restrictedAppKeys: string[] = [],
  { includeHidden = false }: { includeHidden?: boolean } = {},
) => {
  const activeApps = getActiveApps(restrictedAppKeys)

  const schemas = Object.entries(activeApps)
    .flatMap(([appKey, app]) => {
      const isVisible = includeHidden ? () => true : isUserVisible

      const keys =
        schemaType === 'action'
          ? app?.actions?.filter(isVisible).map((action) => action.key) || []
          : app?.triggers?.filter(isVisible).map((trigger) => trigger.key) || []

      if (keys.length === 0) {
        return []
      }

      // Create a separate schema for each appKey/key combination
      return keys.map((key) => {
        // Only add parameters for specific appKey/key combinations
        const isIfThenAction =
          appKey === TOOLBOX_APP_KEY && key === TOOLBOX_ACTIONS.IF_THEN

        const extendedFields: Record<string, z.ZodType> = {
          appKey: z.literal(appKey),
          key: z.literal(key),
        }

        if (isIfThenAction) {
          extendedFields.parameters = ifThenParametersSchema.prefault({})
          extendedFields.ifThenChildCount = ifThenChildCountSchema
        }

        if (
          schemaType === 'action' &&
          appKey === 'formsg' &&
          key === 'mrfSubmission'
        ) {
          extendedFields.isApproval = z.boolean().optional()
        }

        const stepSchema: z.ZodType = baseSchema.extend(extendedFields)

        // extend() cannot type a shape built at runtime, so state its output here.
        return stepSchema as z.ZodType<GeneratedStep<TBaseSchema>>
      })
    })
    .filter(Boolean)

  return z.union(schemas)
}
