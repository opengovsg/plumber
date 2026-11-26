import type { IGlobalVariable } from '@plumber/types'

import type { M365TenantInfo } from '@/config/app-env-vars/m365'
import { getM365TenantInfo } from '@/config/app-env-vars/m365'
import HttpError from '@/errors/http'

import { tryParseGraphApiError } from './parse-graph-api-error'

const checkForExistingFolder = async (
  $: IGlobalVariable,
  tenant: M365TenantInfo,
  userEmail: string,
): Promise<string> => {
  const filterQueryParams = new URLSearchParams({
    filter: `name eq '${userEmail}'`,
    select: 'id',
  }).toString()

  const getFolderIdResult = await $.http.get<{ value: { id: string }[] }>(
    `/v1.0/sites/:sharePointSiteId/drive/root/children?${filterQueryParams}`,
    {
      urlPathParams: {
        sharePointSiteId: tenant.sharePointSiteId,
      },
    },
  )

  return getFolderIdResult.data?.value?.[0]?.id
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
  let folderId = ''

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

    folderId = await checkForExistingFolder($, tenant, userEmail)
  }

  if (!folderId) {
    throw new Error('There was a problem creating your folder.')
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
