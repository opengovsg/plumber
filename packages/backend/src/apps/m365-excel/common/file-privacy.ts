import type { IHttpClient } from '@plumber/types'
import z from 'zod'

import { getM365TenantInfo } from '@/config/app-env-vars/m365'
import type { M365TenantInfo } from '@/config/app-env-vars/m365'
import StepError from '@/errors/step'
import { MAILBOX_PATTERN } from '@/helpers/email-schema'
import logger from '@/helpers/logger'

import type { AuthData } from './auth-data'
import { rethrowHttpErrorAsStepError } from './graph-api-http-error'

// https://learn.microsoft.com/en-us/graph/api/resources/permission?view=graph-rest-1.0#roles-property-values
const sharePointRolesSchema = z.array(z.enum(['read', 'write', 'owner']))

// TEMPORARY (migration-scoped): SSG, WSG and SSG-WSG are merging into SWDA.
// During the migration, a user still logs into Plumber with their legacy email
// (e.g. test@wsg.gov.sg) but their SharePoint file permissions may be
// granted to their new SWDA identity (test@swda.gov.sg) - or vice versa.
// We therefore check write access against both identities. The local part is
// preserved across the migration; only the domain changes.
//
// Remove once the migration is complete and all permissions reference the SWDA
// identity. See also BLOCKED_SIGNUP_DOMAINS in helpers/auth.ts.
const SWDA_LEGACY_DOMAINS = new Set([
  'wsg.gov.sg',
  'ssg.gov.sg',
  'ssg-wsg.gov.sg',
])

const SWDA_DOMAIN = 'swda.gov.sg'

/**
 * Expands a (lowercased) user email into all identities to check for write
 * access. For users on a legacy SWDA domain, this additionally returns the
 * equivalent @swda.gov.sg email. All other users get back just their own email.
 */
export const getWriteAccessEmailCandidates = (
  emailLowerCase: string,
): string[] => {
  const [localPart, domain] = emailLowerCase.split('@')

  if (localPart && SWDA_LEGACY_DOMAINS.has(domain)) {
    return [emailLowerCase, `${localPart}@${SWDA_DOMAIN}`]
  }

  // TODO (ogp-weeloong): artisanal late night code cleanup later thx claude.
  if (localPart && domain === 'mti.gov.sg') {
    return [emailLowerCase, `${localPart}@meti.gov.sg`]
  }

  return [emailLowerCase]
}

// https://learn.microsoft.com/en-us/graph/api/resources/sharepointidentityset?view=graph-rest-1.0
const sharepointFilePermissionsSchema = z
  .object({
    value: z.array(
      z.object({
        roles: sharePointRolesSchema,
        // Guaranteed available since we filter for it
        grantedToV2: z.object({
          siteUser: z.object({
            // Ends with email (see comment in userHasWriteAccessAccordingToSharePointFilePermissionsFORBACKUPONLY)
            loginName: z
              .string()
              // Lowercase since our pipe owner emails are also lowercase
              .toLowerCase(),
          }),
        }),
      }),
    ),
  })
  .transform((response) => response.value)

/**
 * ONLY USED FOR BACKUP!
 *
 * See comment block in fileInfoResponseSchema for more context.
 *
 * At the time of writing, this should never be invoked. If an alert fires and
 * you're looking at this, MS has stopped sending user emails together with file
 * permissions obtained via an expand (i.e. `$expand=permissions`).
 *
 * To resolve, try to find an alternative method to get user emails without
 * spending an extra query. If that is no longer possible, then we have no
 * choice - submit a PR to use this function to check permissions without
 * alerting.
 */
const userHasWriteAccessAccordingToSharePointFilePermissionsFORBACKUPONLY =
  async (
    tenant: M365TenantInfo,
    fileId: string,
    emailCandidatesLowerCase: string[],
    http: IHttpClient,
  ): Promise<boolean> => {
    logger.error(
      'Queried SharePoint file permissions; check source code for next steps',
      {
        event: 'm365-queried-sharepoint-file-permissions',
      },
    )

    // https://learn.microsoft.com/en-us/graph/api/driveitem-list-permissions?view=graph-rest-1.0&tabs=http
    // We query the above /permissions endpoint, which supports the
    // grantedToV2.siteUser.loginName field. This contains the SharePoint identity
    // claim: a `|`-separated field whose last segment contains the user's UPN /
    // email (for M365, at least according to MS' docs).
    //
    // More info on siteUser.loginName:
    // - https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-user-identity-and-properties-in-sharepoint#retrieve-current-website-user-identity-by-using-the-web-object
    // - https://learn.microsoft.com/en-us/answers/questions/349797/understanding-login-name-format-of-sharepoint
    const sharePointFilePermissionsResponse = await http
      .get(
        `/v1.0/sites/:sharePointSiteId/drive/items/:fileId/permissions?$filter=grantedToV2/siteUser/loginName+ne+null&$select=grantedToV2,roles`,
        {
          urlPathParams: {
            fileId,
            sharePointSiteId: tenant.sharePointSiteId,
          },
        },
      )
      .catch(rethrowHttpErrorAsStepError)

    const permissions = sharepointFilePermissionsSchema.parse(
      sharePointFilePermissionsResponse.data,
    )

    return permissions.some((permission) => {
      // Ignore permissions that are not targeted at the pipe owner (or their
      // SWDA-migration alias). We prefix `|` to ensure we don't match the wrong
      // email suffix.
      //
      // NOTE: Although | is allowed in emails in general, it's not allowed in
      // M365. Thus we should not need to worry about false positives like:
      //   User's email: |b@domain.com
      //   Owner's email: a|b@domain.com
      const { loginName } = permission.grantedToV2.siteUser

      const isRelevantPermission = emailCandidatesLowerCase.some((candidate) =>
        loginName.endsWith(`|${candidate}`),
      )

      if (!isRelevantPermission) {
        return false
      }

      return (
        permission.roles.includes('write') || permission.roles.includes('owner')
      )
    })
  }

// https://learn.microsoft.com/en-us/graph/api/resources/permission?view=graph-rest-1.0
//
// NOTE: We're very loose with parsing this as we're _only_ interested in users,
// but MS Graph may return other identities like app identities.
const permissionUserSchema = z.object({
  user: z
    .object({
      // No length cap: one oversized grant must not fail the whole file check.
      email: z.email({ pattern: MAILBOX_PATTERN }).toLowerCase().optional(),
    })
    .optional(),
})

const permissionSchema = z
  .object({
    roles: sharePointRolesSchema,
    grantedTo: permissionUserSchema.optional(),
    grantedToV2: permissionUserSchema.optional(),

    // NOTE: we do not process grantedToIdentities nor grantedToIdentitiesV2
    // because they are only applicable for shared links, not files.
  })
  .transform((permission) => ({
    roles: permission.roles,
    email:
      permission.grantedToV2?.user?.email ??
      permission.grantedTo?.user?.email ??
      null,
  }))

const fileInfoResponseSchema = z
  .object({
    sensitivityLabel: z.object({
      id: z.string().toUpperCase().nullish(),
    }),
    // https://learn.microsoft.com/en-us/graph/api/resources/itemreference?view=graph-rest-1.0
    parentReference: z.object({
      driveType: z.enum(['documentLibrary', 'personal', 'business']),
      id: z.string().toUpperCase(),
      siteId: z.string().toUpperCase().nullish(),
    }),
    permissions: z.array(permissionSchema),
  })
  .transform((response) => {
    // EDGE CASE: Technically, the email field in grantedTo.user is undocumented
    // and there is a very small chance that MS Graph will stop returning it. We
    // only use it because it allows us to save 1 query per file access.
    //
    // To mitigate the risk of using this field, we want to detect if its is
    // deprecated by Microsoft (and fall back to
    // userHasWriteAccessAccordingToSharePointFilePermissionsFORBACKUPONLY).
    // This flag serves this purpose.
    //
    // We know that under normal operation, we should always receive at least 1
    // email: the plumber folder owner's email (it is, at the time of coding,
    // not possible to revoke themselves from their own folder). Thus we know
    // that the email field is truly gone if _all_ permissions no longer have
    // emails.
    const canUseEmailField = response.permissions.some((p) => !!p.email)

    let usersWithWriteAccess: Set<string> | null = null

    if (canUseEmailField) {
      usersWithWriteAccess = new Set<string>()

      const writePermissions = response.permissions.filter(
        (p) => p.roles.includes('write') || p.roles.includes('owner'),
      )

      for (const permission of writePermissions) {
        if (permission.email) {
          usersWithWriteAccess.add(permission.email)
        }
      }
    }

    return {
      sensitivityLabelGuid: response.sensitivityLabel.id ?? null,
      usersWithWriteAccess,
      parentDriveType: response.parentReference.driveType,
      parentDirectoryId: response.parentReference.id,
      siteId: response.parentReference.siteId ?? null,
    }
  })

const queryFilePrivacyInfo = async (
  tenant: M365TenantInfo,
  fileId: string,
  http: IHttpClient,
): Promise<z.infer<typeof fileInfoResponseSchema>> => {
  const response = await http
    .get(
      `/v1.0/sites/:sharePointSiteId/drive/items/:fileId/?$select=sensitivityLabel,parentReference&$expand=permissions`,
      {
        urlPathParams: {
          fileId,
          sharePointSiteId: tenant.sharePointSiteId,
        },
      },
    )
    .catch(rethrowHttpErrorAsStepError)

  return fileInfoResponseSchema.parse(response.data)
}

export const validateCanAccessFile = async (
  userEmail: string,
  authData: AuthData,
  fileId: string,
  http: IHttpClient,
): Promise<void> => {
  const tenant = getM365TenantInfo(authData.tenantKey)
  const plumberFolderId = authData.folderId

  const {
    parentDriveType,
    parentDirectoryId,
    sensitivityLabelGuid,
    siteId,
    usersWithWriteAccess,
  } = await queryFilePrivacyInfo(tenant, fileId, http)

  if (
    !(
      parentDriveType === 'documentLibrary' &&
      plumberFolderId === parentDirectoryId &&
      siteId === tenant.sharePointSiteId
    )
  ) {
    // CAVEAT: It's possible for users to rename their Plumber folder, but
    // folder ID remains the same after renaming. It's unsightly, but I don't
    // see any reason to fail a pipe just because a user renamed their folder.
    //
    // (This means it's possible for users to DoS other users by renaming their
    // folder to the victim's email, but we can track such abusers and follow up
    // with them.)
    throw new StepError({
      name: 'File must be in your Plumber folder',
      solution:
        'Move the file directly into your Plumber folder, then select it again.',
      kind: 'config',
    })
  }

  const emailCandidates = getWriteAccessEmailCandidates(userEmail.toLowerCase())

  const userCanWriteToFile = usersWithWriteAccess
    ? emailCandidates.some((candidate) => usersWithWriteAccess.has(candidate))
    : await userHasWriteAccessAccordingToSharePointFilePermissionsFORBACKUPONLY(
        tenant,
        fileId,
        emailCandidates,
        http,
      )

  if (!userCanWriteToFile) {
    throw new StepError({
      name: 'You need write access to use this file in your pipe.',
      solution: 'Ask the file owner to give you edit access, then try again.',
      kind: 'config',
    })
  }

  if (!sensitivityLabelGuid) {
    throw new StepError({
      name: 'Your file needs a sensitivity label.',
      solution:
        'Add a sensitivity label to your file in Excel, then try again.',
      kind: 'config',
    })
  }

  const isAllowedSensitivity =
    tenant.allowedSensitivityLabelGuids.has(sensitivityLabelGuid)

  if (!isAllowedSensitivity) {
    throw new StepError({
      name: 'File sensitivity should be up to Restricted and Sensitive-Normal.',
      solution:
        'Change the sensitivity label of your file to Restricted and Sensitive-Normal or lower, then try again.',
      kind: 'config',
    })
  }
}
