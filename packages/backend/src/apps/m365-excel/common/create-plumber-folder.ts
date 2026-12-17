import type { IGlobalVariable } from '@plumber/types'
import { z } from 'zod'

import type { M365TenantInfo } from '@/config/app-env-vars/m365'
import { getM365TenantInfo } from '@/config/app-env-vars/m365'
import HttpError from '@/errors/http'
import { UserFacingError } from '@/errors/user-facing-error'
import { logger } from '@/helpers/logger'

import { getWriteAccessEmailCandidates } from './file-privacy'
import { tryParseGraphApiError } from './parse-graph-api-error'

// https://learn.microsoft.com/en-us/graph/api/resources/permission?view=graph-rest-1.0
const folderPermissionsSchema = z.object({
  value: z.array(
    z.object({
      id: z.string(),
      roles: z.array(z.string()).default([]),
      link: z.looseObject({ scope: z.string().nullish() }).nullish(),
      grantedToIdentitiesV2: z.array(z.unknown()).default([]),
      grantedToIdentities: z.array(z.unknown()).default([]),
      grantedTo: z
        .object({
          user: z.object({ email: z.string().nullish() }).nullish(),
        })
        .nullish(),
      grantedToV2: z
        .object({
          user: z.object({ email: z.string().nullish() }).nullish(),
          siteUser: z.object({ loginName: z.string().nullish() }).nullish(),
        })
        .nullish(),
    }),
  ),
  '@odata.nextLink': z.string().nullish(),
})

type FolderPermission = z.infer<typeof folderPermissionsSchema>['value'][number]

type FolderAccess =
  | { kind: 'private' }
  | {
      kind: 'refused'
      hasUserGrant: boolean
      foreignPermissionIds: string[]
      isComplete: boolean
    }

/**
 * Returns the lowercased email of the one user a permission grants access to.
 */
const getGranteeEmail = (permission: FolderPermission): string | null => {
  // A link with a user named on it is still a link anyone holding it can use.
  if (permission.link !== undefined && permission.link !== null) {
    return null
  }

  const email =
    permission.grantedToV2?.user?.email ??
    permission.grantedTo?.user?.email ??
    ''

  if (email !== '') {
    return email.toLowerCase()
  }

  // M365 forbids `|` in emails, so the last segment is the whole email.
  const loginName = permission.grantedToV2?.siteUser?.loginName ?? ''
  const loginEmail = loginName.toLowerCase().split('|').pop() ?? ''

  return loginEmail === '' ? null : loginEmail
}

const isOwnerGrantToUser = (
  permission: FolderPermission,
  emailCandidates: string[],
): boolean => {
  // Graph reports the full control that the invite grants as `owner`.
  if (!permission.roles.includes('owner')) {
    return false
  }

  const email = getGranteeEmail(permission)

  return email !== null && emailCandidates.includes(email)
}

// Site owners can already open every folder on the site, so their grants expose nothing.
const isGrantToTrustedSiteOwner = (
  permission: FolderPermission,
  tenant: M365TenantInfo,
): boolean => {
  const email = getGranteeEmail(permission)

  return email !== null && tenant.trustedSiteOwnerEmails.has(email)
}

// Plumber folders carry this link, and it only works for people who already have access.
const isExistingAccessLink = (permission: FolderPermission): boolean =>
  permission.link?.scope === 'existingAccess' &&
  permission.grantedToIdentitiesV2.length === 0 &&
  permission.grantedToIdentities.length === 0 &&
  (permission.grantedToV2 ?? null) === null &&
  (permission.grantedTo ?? null) === null

/**
 * A full-control user can rename their own folder to a colleague's email.
 * Adopting it would let them read the colleague's workbooks.
 */
const checkFolderAccess = async (
  $: IGlobalVariable,
  tenant: M365TenantInfo,
  folderId: string,
  userEmail: string,
): Promise<FolderAccess> => {
  const response = await $.http.get(
    '/v1.0/sites/:sharePointSiteId/drive/items/:folderId/permissions',
    {
      urlPathParams: {
        sharePointSiteId: tenant.sharePointSiteId,
        folderId,
      },
    },
  )

  const permissions = folderPermissionsSchema.parse(response.data)

  const emailCandidates = getWriteAccessEmailCandidates(userEmail.toLowerCase())

  const hasUserGrant = permissions.value.some((permission) =>
    isOwnerGrantToUser(permission, emailCandidates),
  )

  const foreignPermissionIds = permissions.value.flatMap((permission) =>
    isOwnerGrantToUser(permission, emailCandidates) ||
    isGrantToTrustedSiteOwner(permission, tenant) ||
    isExistingAccessLink(permission)
      ? []
      : [permission.id],
  )

  // The user's own grant is required because an incomplete permission list would otherwise look safe.
  // A private folder's few grants fit on one page, so a second page means foreign grants.
  const isComplete = (permissions['@odata.nextLink'] ?? '') === ''

  if (!hasUserGrant || foreignPermissionIds.length > 0 || !isComplete) {
    return { kind: 'refused', hasUserGrant, foreignPermissionIds, isComplete }
  }

  return { kind: 'private' }
}

const existingFolderSchema = z.object({
  id: z.string(),
  folder: z.looseObject({}).optional(),
})

const findExistingFolderId = async (
  $: IGlobalVariable,
  tenant: M365TenantInfo,
  userEmail: string,
): Promise<string | null> => {
  const response = await $.http.get(
    '/v1.0/sites/:sharePointSiteId/drive/root:/:folderName?$select=id,folder',
    {
      urlPathParams: {
        sharePointSiteId: tenant.sharePointSiteId,
        folderName: userEmail,
      },
    },
  )

  const item = existingFolderSchema.parse(response.data)

  // A file with the user's email as its name also collides, but cannot be a Plumber folder.
  return item.folder ? item.id : null
}

const deleteFolder = async (
  $: IGlobalVariable,
  tenant: M365TenantInfo,
  folderId: string,
): Promise<void> => {
  try {
    await $.http.delete('/v1.0/sites/:sharePointSiteId/drive/items/:folderId', {
      urlPathParams: {
        sharePointSiteId: tenant.sharePointSiteId,
        folderId,
      },
    })
  } catch (error) {
    // The caller's error explains the failure better, so only record this one.
    logger.error('Failed to delete an uninvited M365 Plumber folder', {
      event: 'm365-uninvited-plumber-folder-delete-failed',
      folderId,
      status: error instanceof HttpError ? error.response.status : undefined,
    })
  }
}

/**
 * IMPORTANT: Pass only a folder this request created, never an existing one.
 */
const cleanUpAfterFailedInvite = async (
  $: IGlobalVariable,
  tenant: M365TenantInfo,
  tenantKey: string,
  folderId: string,
  userEmail: string,
): Promise<'invited' | 'not-invited'> => {
  // Graph can apply an invite whose response was lost, and a concurrent registration may have saved the folder.
  const access = await checkFolderAccess($, tenant, folderId, userEmail).catch(
    () => null,
  )

  if (access?.kind === 'private') {
    return 'invited'
  }

  if (access?.kind === 'refused' && access.isComplete) {
    // This request just created the folder, and registration never adopts it without the user's grant, so it holds no workbooks.
    await deleteFolder($, tenant, folderId)
  } else {
    // A failed or partial read may hide a grant that a concurrent registration relies on.
    logger.warn('Kept an M365 Plumber folder whose invite result is unknown', {
      event: 'm365-plumber-folder-invite-result-unknown',
      tenantKey,
      folderId,
      readFailed: access === null,
    })
  }

  return 'not-invited'
}

export const createPlumberFolder = async (
  tenantKey: string,
  $: IGlobalVariable,
): Promise<string> => {
  if (!$.user?.email) {
    throw new Error('User email unavailable')
  }

  const userEmail = $.user.email

  const tenant = getM365TenantInfo(tenantKey)

  // Create folder
  let folderId: string | null = ''
  let isExistingFolder = false

  try {
    const createFolderResult = await $.http.post<{ id: string }>(
      '/v1.0/sites/:sharePointSiteId/drive/root/children',
      {
        name: userEmail,
        folder: {},
      },
      {
        urlPathParams: {
          sharePointSiteId: tenant.sharePointSiteId,
        },
      },
    )

    folderId = createFolderResult.data.id
  } catch (error) {
    const folderAlreadyExists =
      error instanceof HttpError &&
      tryParseGraphApiError(error)?.code === 'nameAlreadyExists'

    if (!folderAlreadyExists) {
      throw error
    }

    folderId = await findExistingFolderId($, tenant, userEmail)
    isExistingFolder = true
  }

  if (!folderId) {
    throw new Error('There was a problem creating your folder.')
  }

  if (isExistingFolder) {
    const access = await checkFolderAccess($, tenant, folderId, userEmail)

    if (access.kind === 'refused') {
      logger.warn('Refused to adopt an existing M365 Plumber folder', {
        event: 'm365-existing-plumber-folder-refused',
        tenantKey,
        folderId,
        hasUserGrant: access.hasUserGrant,
        foreignPermissionIds: access.foreignPermissionIds,
        isComplete: access.isComplete,
      })
      // Without full control, the user cannot see or change the folder's sharing.
      throw new UserFacingError(
        access.hasUserGrant
          ? `A folder titled ${userEmail} already exists, and other people can access it. Remove their access to the folder, then try again.`
          : `A folder titled ${userEmail} already exists, but you do not have full control of it. Contact Plumber support to set up your folder.`,
      )
    }
  }

  // Make user the folder owner.
  // NOTE: If they already have an existing folder, then this becomes a no-op.
  try {
    await $.http.post(
      '/v1.0/sites/:sharePointSiteId/drive/items/:folderId/invite',
      {
        recipients: [{ email: userEmail }],
        requireSignIn: true,
        sendInvitation: false,
        roles: ['sp.full control'],
        retainInheritedPermissions: false,
      },
      {
        urlPathParams: {
          sharePointSiteId: tenant.sharePointSiteId,
          folderId,
        },
      },
    )
  } catch (error) {
    // A retry refuses a folder without the user's grant, so a leftover folder would block onboarding.
    if (
      !isExistingFolder &&
      (await cleanUpAfterFailedInvite(
        $,
        tenant,
        tenantKey,
        folderId,
        userEmail,
      )) === 'invited'
    ) {
      return folderId
    }

    if (error instanceof HttpError) {
      const errorCode = tryParseGraphApiError(error)?.code

      /**
       * Local sharepoint gives this error: Your organization's policies don't allow you to share with these users. Please contact your IT department for help.
       * Prod sharepoint gives this error: One or more users could not be resolved.
       */
      if (errorCode === 'noResolvedUsers') {
        throw new Error(
          'Group emails or shared mailboxes are not supported. Please use your personal SharePoint email instead.',
          { cause: error },
        )
      }
    }

    throw error
  }

  return folderId
}
