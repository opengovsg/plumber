import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'
import { makeHttpError } from '@/test/make-http-error'

import { createPlumberFolder } from '../../common/create-plumber-folder'

const mocks = vi.hoisted(() => ({
  httpPost: vi.fn<IGlobalVariable['http']['post']>(),
  httpGet: vi.fn<IGlobalVariable['http']['get']>(),
  httpDelete: vi.fn<IGlobalVariable['http']['delete']>(),
  getM365TenantInfo: vi.fn<
    (typeof import('@/config/app-env-vars/m365'))['getM365TenantInfo']
  >(() => ({
    label: 'test-tenant',
    id: 'test-tenant-id',
    sharePointSiteId: 'test-sharepoint-site-id',
    clientId: 'abcd',
    clientThumbprint: 'abcd',
    clientPrivateKey: 'abcd',
    allowedSensitivityLabelGuids: new Set(),
    trustedSiteOwnerEmails: new Set(['site-owner@open.gov.sg']),
  })),
}))

vi.mock('@/config/app-env-vars/m365', () => ({
  getM365TenantInfo: mocks.getM365TenantInfo,
}))

const mockExistingFolderWithPermissions = (permissions: unknown[]): void => {
  mocks.httpPost.mockRejectedValueOnce(
    makeHttpError({
      data: { error: { code: 'nameAlreadyExists', message: '' } },
    }),
  )
  mocks.httpGet
    .mockResolvedValueOnce({
      data: { id: 'existing-folder-id', folder: {} },
    })
    .mockResolvedValueOnce({ data: { value: permissions } })
}

describe('Create plumber folder', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = fromPartial<IGlobalVariable>({
      http: {
        post: mocks.httpPost,
        get: mocks.httpGet,
        delete: mocks.httpDelete,
      },
      user: {
        email: 'test@open.gov.sg',
      },
    })
  })

  afterEach(() => {
    mocks.httpPost.mockReset()
    mocks.httpGet.mockReset()
    mocks.httpDelete.mockReset()
    mocks.getM365TenantInfo.mockReset()
    mocks.getM365TenantInfo.mockImplementation(() => ({
      label: 'test-tenant',
      id: 'test-tenant-id',
      sharePointSiteId: 'test-sharepoint-site-id',
      clientId: 'abcd',
      clientThumbprint: 'abcd',
      clientPrivateKey: 'abcd',
      allowedSensitivityLabelGuids: new Set(),
      trustedSiteOwnerEmails: new Set(['site-owner@open.gov.sg']),
    }))
  })

  it('calls the appropriate Graph API endpoints to create a folder and grants user access', async () => {
    mocks.httpPost
      // First call to create folder
      .mockReturnValueOnce({
        data: { id: 'test-folder-id' },
      })
      // 2nd call to grant access; no return value is needed but we mock to
      // prevent outgoing call.
      .mockImplementationOnce(() => {
        // intentionally empty
        return
      })

    await createPlumberFolder('local-dev', $)
    expect(mocks.httpPost).toHaveBeenNthCalledWith(
      1,
      '/v1.0/sites/:sharePointSiteId/drive/root/children',
      {
        name: 'test@open.gov.sg',
        folder: {},
      },
      {
        urlPathParams: {
          sharePointSiteId: 'test-sharepoint-site-id',
        },
      },
    )
    expect(mocks.httpPost).toHaveBeenNthCalledWith(
      2,
      '/v1.0/sites/:sharePointSiteId/drive/items/:folderId/invite',
      {
        recipients: [{ email: 'test@open.gov.sg' }],
        requireSignIn: true,
        sendInvitation: false,
        roles: ['sp.full control'],
        retainInheritedPermissions: false,
      },
      {
        urlPathParams: {
          sharePointSiteId: 'test-sharepoint-site-id',
          folderId: 'test-folder-id',
        },
      },
    )
  })

  it("errors out if user's email is not set", async () => {
    $.user!.email = ''
    await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
      'User email unavailable',
    )
  })

  it('proceeds with permission granting if folder already exists', async () => {
    mocks.httpPost
      // First call to error out with "folder already exists"
      .mockRejectedValueOnce(
        makeHttpError({
          data: {
            error: {
              code: 'nameAlreadyExists',
              message: '',
            },
          },
        }),
      )
      // 2nd call to grant access; no return value is needed but we mock to
      // prevent outgoing call.
      .mockImplementationOnce(() => {
        // intentionally empty
        return
      })
    mocks.httpGet
      .mockResolvedValueOnce({
        data: { id: 'existing-folder-id', folder: {} },
      })
      .mockResolvedValueOnce({
        data: {
          value: [
            {
              id: 'user-grant',
              roles: ['owner'],
              grantedToV2: { user: { email: 'test@open.gov.sg' } },
            },
          ],
        },
      })

    await createPlumberFolder('local-dev', $)

    expect(mocks.httpGet).toHaveBeenNthCalledWith(
      1,
      '/v1.0/sites/:sharePointSiteId/drive/root:/:folderName?$select=id,folder',
      {
        urlPathParams: {
          sharePointSiteId: 'test-sharepoint-site-id',
          folderName: 'test@open.gov.sg',
        },
      },
    )
    expect(mocks.httpGet).toHaveBeenNthCalledWith(
      2,
      '/v1.0/sites/:sharePointSiteId/drive/items/:folderId/permissions',
      {
        urlPathParams: {
          sharePointSiteId: 'test-sharepoint-site-id',
          folderId: 'existing-folder-id',
        },
      },
    )
    expect(mocks.httpPost).toHaveBeenNthCalledWith(
      2,
      '/v1.0/sites/:sharePointSiteId/drive/items/:folderId/invite',
      {
        recipients: [{ email: 'test@open.gov.sg' }],
        requireSignIn: true,
        sendInvitation: false,
        roles: ['sp.full control'],
        retainInheritedPermissions: false,
      },
      {
        urlPathParams: {
          sharePointSiteId: 'test-sharepoint-site-id',
          folderId: 'existing-folder-id',
        },
      },
    )
  })

  it.each([
    {
      name: 'a grant to the user in a different case',
      permissions: [
        {
          id: 'user-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'TEST@open.gov.sg' } },
        },
      ],
    },
    {
      name: 'a grant to the user found only via siteUser',
      permissions: [
        {
          id: 'user-grant',
          roles: ['owner'],
          grantedToV2: {
            siteUser: { loginName: 'i:0#.f|membership|test@open.gov.sg' },
          },
        },
      ],
    },
    {
      name: 'grants to the trusted site owners',
      permissions: [
        {
          id: 'user-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'test@open.gov.sg' } },
        },
        {
          id: 'site-owner-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'Site-Owner@open.gov.sg' } },
        },
      ],
    },
    {
      name: 'a grant to a trusted site owner found only via siteUser',
      permissions: [
        {
          id: 'user-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'test@open.gov.sg' } },
        },
        {
          id: 'site-owner-grant',
          roles: ['owner'],
          grantedToV2: {
            siteUser: {
              loginName: 'i:0#.f|membership|site-owner@open.gov.sg',
            },
          },
        },
      ],
    },
    {
      name: 'an existing-access link',
      permissions: [
        {
          id: 'user-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'test@open.gov.sg' } },
        },
        {
          id: 'existing-access-link',
          roles: ['read'],
          grantedToIdentitiesV2: [],
          grantedToIdentities: [],
          link: { scope: 'existingAccess', type: 'view' },
        },
      ],
    },
  ])('adopts an existing folder with $name', async ({ permissions }) => {
    mocks.httpPost
      .mockRejectedValueOnce(
        makeHttpError({
          data: { error: { code: 'nameAlreadyExists', message: '' } },
        }),
      )
      .mockReturnValueOnce(undefined)
    mocks.httpGet
      .mockResolvedValueOnce({
        data: { id: 'existing-folder-id', folder: {} },
      })
      .mockResolvedValueOnce({ data: { value: permissions } })

    await expect(createPlumberFolder('local-dev', $)).resolves.toBe(
      'existing-folder-id',
    )
  })

  it('adopts an existing folder granted to the SWDA alias of a legacy-domain user', async () => {
    $.user!.email = 'test@wsg.gov.sg'
    mocks.httpPost
      .mockRejectedValueOnce(
        makeHttpError({
          data: { error: { code: 'nameAlreadyExists', message: '' } },
        }),
      )
      .mockReturnValueOnce(undefined)
    mocks.httpGet
      .mockResolvedValueOnce({
        data: { id: 'existing-folder-id', folder: {} },
      })
      .mockResolvedValueOnce({
        data: {
          value: [
            {
              id: 'user-grant',
              roles: ['owner'],
              grantedToV2: { user: { email: 'test@swda.gov.sg' } },
            },
          ],
        },
      })

    await expect(createPlumberFolder('local-dev', $)).resolves.toBe(
      'existing-folder-id',
    )
  })

  it('errors out if create folder failed and reason was not due to folder existing', async () => {
    mocks.httpPost
      // First call to error out some random error message
      .mockRejectedValueOnce(
        makeHttpError({
          data: {
            error: {
              code: 'transientFailure',
            },
          },
        }),
      )
      // 2nd call to grant access; no return value is needed but we mock to
      // prevent outgoing call.
      .mockImplementationOnce(() => {
        // intentionally empty
        return
      })

    const error = await createPlumberFolder('local-dev', $).catch(
      (thrown) => thrown,
    )

    expect(error).toBeInstanceOf(HttpError)
    expect(error.response.data.error.code).toBe('transientFailure')
  })

  it('errors out if folder ID is null after creating folder', async () => {
    mocks.httpPost
      // Make create folder API return null
      .mockReturnValueOnce({
        data: { id: null },
      })

    await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
      /a problem creating your folder/,
    )
  })

  describe('when the invite fails', () => {
    const inviteError = makeHttpError({
      status: 503,
      data: { error: { code: 'serviceNotAvailable', message: '' } },
    })

    beforeEach(() => {
      mocks.httpGet.mockResolvedValue({ data: { value: [] } })
    })

    it('keeps the folder if the invite took effect despite the error', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(inviteError)
      mocks.httpGet.mockResolvedValueOnce({
        data: {
          value: [
            {
              id: 'user-grant',
              roles: ['owner'],
              grantedToV2: { user: { email: 'test@open.gov.sg' } },
            },
            {
              id: 'site-owner-grant',
              roles: ['owner'],
              grantedToV2: { user: { email: 'site-owner@open.gov.sg' } },
            },
          ],
        },
      })

      await expect(createPlumberFolder('local-dev', $)).resolves.toBe(
        'new-folder-id',
      )
      expect(mocks.httpDelete).not.toHaveBeenCalled()
    })

    it('deletes the folder if the user only holds a read grant', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(inviteError)
      mocks.httpGet.mockResolvedValueOnce({
        data: {
          value: [
            {
              id: 'user-read-grant',
              roles: ['read'],
              grantedToV2: { user: { email: 'test@open.gov.sg' } },
            },
          ],
        },
      })

      await expect(createPlumberFolder('local-dev', $)).rejects.toBe(
        inviteError,
      )
      expect(mocks.httpDelete).toHaveBeenCalledOnce()
    })

    it('keeps the folder if its permissions cannot be read', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(inviteError)
      mocks.httpGet.mockRejectedValueOnce(makeHttpError({ status: 503 }))

      await expect(createPlumberFolder('local-dev', $)).rejects.toBe(
        inviteError,
      )
      expect(mocks.httpDelete).not.toHaveBeenCalled()
    })

    it('keeps the folder if its permissions span more than one page', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(inviteError)
      mocks.httpGet.mockResolvedValueOnce({
        data: {
          value: [],
          '@odata.nextLink': 'https://graph.microsoft.com/next-page',
        },
      })

      await expect(createPlumberFolder('local-dev', $)).rejects.toBe(
        inviteError,
      )
      expect(mocks.httpDelete).not.toHaveBeenCalled()
    })

    it('deletes the folder it just created, so a retry can create it again', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(inviteError)

      await expect(createPlumberFolder('local-dev', $)).rejects.toBe(
        inviteError,
      )
      expect(mocks.httpDelete).toHaveBeenCalledWith(
        '/v1.0/sites/:sharePointSiteId/drive/items/:folderId',
        {
          urlPathParams: {
            sharePointSiteId: 'test-sharepoint-site-id',
            folderId: 'new-folder-id',
          },
        },
      )
    })

    it('deletes the folder it just created for a group email', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(
          makeHttpError({
            data: { error: { code: 'noResolvedUsers', message: '' } },
          }),
        )

      await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
        /Group emails or shared mailboxes are not supported/u,
      )
      expect(mocks.httpDelete).toHaveBeenCalledOnce()
    })

    it('still throws the invite error if the delete also fails', async () => {
      mocks.httpPost
        .mockResolvedValueOnce({ data: { id: 'new-folder-id' } })
        .mockRejectedValueOnce(inviteError)
      mocks.httpDelete.mockRejectedValueOnce(makeHttpError({ status: 503 }))

      await expect(createPlumberFolder('local-dev', $)).rejects.toBe(
        inviteError,
      )
    })

    it('never deletes an existing folder', async () => {
      mocks.httpPost
        .mockRejectedValueOnce(
          makeHttpError({
            data: { error: { code: 'nameAlreadyExists', message: '' } },
          }),
        )
        .mockRejectedValueOnce(inviteError)
      mocks.httpGet
        .mockResolvedValueOnce({
          data: { id: 'existing-folder-id', folder: {} },
        })
        .mockResolvedValueOnce({
          data: {
            value: [
              {
                id: 'user-grant',
                roles: ['owner'],
                grantedToV2: { user: { email: 'test@open.gov.sg' } },
              },
            ],
          },
        })

      await expect(createPlumberFolder('local-dev', $)).rejects.toBe(
        inviteError,
      )
      expect(mocks.httpDelete).not.toHaveBeenCalled()
    })
  })

  describe('when an existing folder is refused', () => {
    it('asks a user with full control to remove the other access', async () => {
      mockExistingFolderWithPermissions([
        {
          id: 'user-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'test@open.gov.sg' } },
        },
        {
          id: 'other-grant',
          roles: ['write'],
          grantedToV2: { user: { email: 'other@open.gov.sg' } },
        },
      ])

      await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
        /Remove their access to the folder, then try again/u,
      )
    })

    it('sends a user without full control to support', async () => {
      mockExistingFolderWithPermissions([
        {
          id: 'other-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: 'other@open.gov.sg' } },
        },
      ])

      const error = createPlumberFolder('local-dev', $)
      await expect(error).rejects.toThrow(/Contact Plumber support/u)
      await expect(error).rejects.not.toThrow(/Remove their access/u)
    })
  })

  it('errors out if the item that has the folder name is a file', async () => {
    mocks.httpPost.mockRejectedValueOnce(
      makeHttpError({
        data: { error: { code: 'nameAlreadyExists', message: '' } },
      }),
    )
    mocks.httpGet.mockResolvedValueOnce({ data: { id: 'existing-file-id' } })

    await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
      /a problem creating your folder/,
    )
    expect(mocks.httpPost).toHaveBeenCalledOnce()
  })
})
