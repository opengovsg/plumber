import z from 'zod'

import appConfig from '../app'

// TODO: remove this once all stable
export const M365_STEPS_LIMIT_PER_SEC = Number(
  process.env.M365_STEPS_LIMIT_PER_SEC ?? 1,
)

if (!appConfig) {
  throw new Error('Cyclic import of appConfig from app-env-vars')
}

// Default to 1 action per second.
export const M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS = Number(
  process.env.M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS ?? '1000',
)

if (
  isNaN(M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS) ||
  !Number.isInteger(M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS)
) {
  throw new TypeError(
    'M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS environment variable is not a valid integer!',
  )
}

const sensitivityLabelGuidsSchema = z
  .string()
  .trim()
  .transform((val) => val.split(','))
  .pipe(
    z
      .array(
        z
          .string()
          .trim()
          // Microsoft's GUID is just a UUID :/
          .uuid()
          .transform((guid) => guid.toUpperCase()),
      )
      // Must have at least 1 item; otherwise, no file can be processed.
      .min(1)
      .transform((guids) => new Set<string>(guids)),
  )

// Blank or malformed values only fail folder checks closed, so a bad edit never stops the app from booting.
export const trustedSiteOwnerEmailsSchema = z
  .string()
  .optional()
  .transform(
    (csv) =>
      new Set<string>(
        (csv ?? '')
          .split(',')
          .map((email) => email.trim().toLowerCase())
          .filter((email) => email.length > 0),
      ),
  )

export interface M365TenantInfo {
  // Internal descriptive label for easier referencing
  label: string

  id: string
  sharePointSiteId: string
  clientId: string
  clientThumbprint: string
  clientPrivateKey: string

  allowedSensitivityLabelGuids: ReadonlySet<string>

  // Lowercased. SharePoint lists each site owner as an owner of every Plumber folder.
  trustedSiteOwnerEmails: ReadonlySet<string>
}

const makeTenantInfo = (opts: Partial<M365TenantInfo>): M365TenantInfo => {
  const {
    label,
    id,
    sharePointSiteId,
    clientId,
    clientThumbprint,
    clientPrivateKey,
    allowedSensitivityLabelGuids,
    trustedSiteOwnerEmails,
  } = opts

  if (
    !label ||
    !id ||
    !sharePointSiteId ||
    !clientId ||
    !clientThumbprint ||
    !clientPrivateKey ||
    !allowedSensitivityLabelGuids ||
    !trustedSiteOwnerEmails
  ) {
    throw new Error(
      `M365 tenant '${
        label ?? 'missing-label'
      }' env vars need to be configured!`,
    )
  }

  return {
    label,
    id: id.toUpperCase(), // GUID, can upper-case
    sharePointSiteId: sharePointSiteId.toUpperCase(), // GUID; can upper-case
    clientId,
    clientThumbprint,
    clientPrivateKey,
    allowedSensitivityLabelGuids, // GUIDs; already upper-cased
    trustedSiteOwnerEmails,
  }
}

export const m365TenantInfo = Object.freeze({
  'sg-govt': makeTenantInfo({
    label: 'SG Govt SharePoint',
    id: process.env.M365_SG_GOVT_TENANT_ID,
    sharePointSiteId: process.env.M365_SG_GOVT_SHAREPOINT_SITE_ID,
    clientId: process.env.M365_SG_GOVT_CLIENT_ID,
    clientThumbprint: process.env.M365_SG_GOVT_CLIENT_THUMBPRINT,
    clientPrivateKey: process.env.M365_SG_GOVT_CLIENT_PRIVATE_KEY,
    allowedSensitivityLabelGuids: sensitivityLabelGuidsSchema.parse(
      process.env.M365_SG_GOVT_ALLOWED_SENSITIVITY_LABEL_GUIDS_CSV,
    ),
    trustedSiteOwnerEmails: trustedSiteOwnerEmailsSchema.parse(
      process.env.M365_SG_GOVT_TRUSTED_SITE_OWNER_EMAILS_CSV,
    ),
  }),
  'sg-moe': makeTenantInfo({
    label: 'SG MOE SharePoint',
    id: process.env.M365_SG_MOE_TENANT_ID,
    sharePointSiteId: process.env.M365_SG_MOE_SHAREPOINT_SITE_ID,
    clientId: process.env.M365_SG_MOE_CLIENT_ID,
    clientThumbprint: process.env.M365_SG_MOE_CLIENT_THUMBPRINT,
    clientPrivateKey: process.env.M365_SG_MOE_CLIENT_PRIVATE_KEY,
    allowedSensitivityLabelGuids: sensitivityLabelGuidsSchema.parse(
      process.env.M365_SG_MOE_ALLOWED_SENSITIVITY_LABEL_GUIDS_CSV,
    ),
    trustedSiteOwnerEmails: trustedSiteOwnerEmailsSchema.parse(
      process.env.M365_SG_MOE_TRUSTED_SITE_OWNER_EMAILS_CSV,
    ),
  }),
  ...(appConfig.isProd
    ? {}
    : {
        'local-dev': makeTenantInfo({
          label: 'Local Development SharePoint',
          id: process.env.M365_LOCAL_DEV_TENANT_ID,
          sharePointSiteId: process.env.M365_LOCAL_DEV_SHAREPOINT_SITE_ID,
          clientId: process.env.M365_LOCAL_DEV_CLIENT_ID,
          clientThumbprint: process.env.M365_LOCAL_DEV_CLIENT_THUMBPRINT,
          clientPrivateKey: process.env.M365_LOCAL_DEV_CLIENT_PRIVATE_KEY,
          allowedSensitivityLabelGuids: sensitivityLabelGuidsSchema.parse(
            process.env.M365_LOCAL_DEV_ALLOWED_SENSITIVITY_LABEL_GUIDS_CSV,
          ),
          trustedSiteOwnerEmails: trustedSiteOwnerEmailsSchema.parse(
            process.env.M365_LOCAL_DEV_TRUSTED_SITE_OWNER_EMAILS_CSV,
          ),
        }),
      }),
})

//
// Convenience stuff
//

export type M365TenantKey = keyof typeof m365TenantInfo

// OK to cast Object.keys since m365TenantInfo is frozen.
export const m365TenantKeys = Object.keys(m365TenantInfo) as M365TenantKey[]

export const isM365TenantKey = (key: string): key is M365TenantKey =>
  Object.keys(m365TenantInfo).includes(key)

export const getM365TenantInfo = (key: string): M365TenantInfo => {
  if (!isM365TenantKey(key)) {
    throw new Error(`${key} is an invalid M365 tenant.`)
  }

  const tenantInfo = m365TenantInfo[key]

  if (!tenantInfo) {
    throw new Error(`${key} is an invalid M365 tenant.`)
  }

  return tenantInfo
}
