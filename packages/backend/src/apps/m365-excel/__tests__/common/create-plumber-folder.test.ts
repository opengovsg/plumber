import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'

import { makeHttpError } from '../../../../../test/utils/make-http-error'
import { createPlumberFolder } from '../../common/create-plumber-folder'

const mocks = vi.hoisted(() => ({
  httpPost: vi.fn<IGlobalVariable['http']['post']>(),
  httpGet: vi.fn<IGlobalVariable['http']['get']>(),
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
  })),
}))

vi.mock(import('@/config/app-env-vars/m365'), () => ({
  getM365TenantInfo: mocks.getM365TenantInfo,
}))

describe('Create plumber folder', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = fromPartial<IGlobalVariable>({
      http: {
        post: mocks.httpPost,
        get: mocks.httpGet,
      },
      user: {
        email: 'test@open.gov.sg',
      },
    })
  })

  afterEach(() => {
    mocks.httpPost.mockReset()
    mocks.httpGet.mockReset()
    mocks.getM365TenantInfo.mockReset()
    mocks.getM365TenantInfo.mockImplementation(() => ({
      label: 'test-tenant',
      id: 'test-tenant-id',
      sharePointSiteId: 'test-sharepoint-site-id',
      clientId: 'abcd',
      clientThumbprint: 'abcd',
      clientPrivateKey: 'abcd',
      allowedSensitivityLabelGuids: new Set(),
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
      // Mock get folder API to return null ID
      .mockResolvedValueOnce({
        data: {
          value: [{ id: 'existing-folder-id' }],
        },
      })

    await createPlumberFolder('local-dev', $)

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

    try {
      await createPlumberFolder('local-dev', $)
    } catch (error) {
      if (!(error instanceof HttpError)) {
        expect.unreachable()
      }

      expect(error.response.data.error.code === 'transientFailure')
    }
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

  it("errors out if folder ID is null after trying to grab existing folder's ID", async () => {
    mocks.httpPost
      // Mock create folder API to error out with "folder already exists"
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
    mocks.httpGet
      // Mock get folder API to return null ID
      .mockResolvedValueOnce({
        data: {
          value: [{ id: null }],
        },
      })

    await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
      /a problem creating your folder/,
    )
  })
})
