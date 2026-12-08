import { isSetupGuideAppEvent } from '@plumber/shared'
import type { SetupGuideAppEvent } from '@plumber/shared'
import type { IFlowTemplateConfig } from '@plumber/types'
import type { ComponentType } from 'react'
import * as Icons from 'react-icons/bi'

import * as URLS from '@/config/urls'

interface TemplateIconProps {
  iconName?: string | null
  fontSize?: string
}

export const TemplateIcon = ({
  iconName = 'BiQuestionMark', // fallback icon
  fontSize = '1.5rem',
}: TemplateIconProps) => {
  if (iconName === null) {
    return <></>
  }

  const IconComponent = (
    Icons as Record<string, ComponentType<{ fontSize?: string }>>
  )[iconName]

  return <IconComponent fontSize={fontSize} />
}

const COMMUNITY_TEMPLATE_ICONS = [
  'BiBriefcase',
  'BiBulb',
  'BiCompass',
  'BiCube',
  'BiExtension',
  'BiLayer',
  'BiPaperPlane',
  'BiPin',
  'BiRocket',
  'BiSpreadsheet',
  'BiTask',
  'BiTimeFive',
  'BiTrendingUp',
  'BiWrench',
]

/**
 * Community templates have no icon. Hashing the id keeps each one's icon the
 * same across renders, visits and views.
 */
export const getTemplateIconName = ({
  id,
  iconName,
  isBuiltIn,
}: {
  id: string
  iconName?: string
  isBuiltIn?: boolean
}): string | undefined => {
  if (iconName || isBuiltIn) {
    return iconName
  }

  let hash = 0

  for (const char of id) {
    hash = (hash * 31 + char.charCodeAt(0)) | 0
  }

  return COMMUNITY_TEMPLATE_ICONS[
    Math.abs(hash) % COMMUNITY_TEMPLATE_ICONS.length
  ]
}

/**
 * chose app_event key since it is unique among all triggers and actions
 * key: app_event key pair, value: help message
 * <<form_id>> and <<tile_id>> have to be replaced
 */
const FORM_ID_PLACEHOLDER = '<<form_id>>'
const TILE_ID_PLACEHOLDER = '<<tile_id>>'
const tileLink = URLS.TILE(TILE_ID_PLACEHOLDER)

export const HELP_MESSAGE_MAP: Record<SetupGuideAppEvent, string> = {
  formsg_newSubmission: `Connect your form to this step. Here is an [example](https://form.gov.sg/${FORM_ID_PLACEHOLDER}) for this template.`,
  tiles_createTileRow: `We’ve already created a [Tile](${tileLink}) for you that you can customise in this step.`,
  tiles_findSingleRow: `This step finds a row in your [Tile](${tileLink}) based on conditions you set.`,
  tiles_updateSingleRow: `This step updates the row that was found in your [Tile](${tileLink}). You need a Find row step before this.`,
  postman_sendTransactionalEmail:
    'Customise how your email looks like in this step.',
  slack_sendMessageToChannel: 'Connect a Slack channel in this step.',
  'telegram-bot_sendMessage': 'Connect your Telegram bot in this step.',
}

const UNFILLED_PLACEHOLDER_REGEX = /<<[a-z_]+>>/u

/**
 * Prefers the step's own table, since a template can create several tiles.
 * Returns '' if a placeholder stays unfilled, to avoid showing a broken link.
 */
export const replacePlaceholdersForHelpMessage = (
  appEventKey?: string,
  templateConfig?: IFlowTemplateConfig,
  stepTableId?: string,
): string => {
  if (!appEventKey || !templateConfig) {
    return ''
  }

  let helpMessage = isSetupGuideAppEvent(appEventKey)
    ? HELP_MESSAGE_MAP[appEventKey]
    : ''

  const { formId } = templateConfig
  const tileId = stepTableId || templateConfig.tileId

  if (formId) {
    helpMessage = helpMessage.replace(FORM_ID_PLACEHOLDER, formId)
  }

  if (tileId) {
    helpMessage = helpMessage.replace(TILE_ID_PLACEHOLDER, tileId)
  }

  return UNFILLED_PLACEHOLDER_REGEX.test(helpMessage) ? '' : helpMessage
}
