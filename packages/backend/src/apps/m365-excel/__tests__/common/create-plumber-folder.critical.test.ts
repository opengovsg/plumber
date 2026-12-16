/**
 * Business rule:
 * - "When a root folder named after an un-onboarded user's email exists and
 *   a user outside the tenant's trusted site owners holds permissions on it,
 *   onboarding does not produce a folderId that the other user can access."
 */
import type { IGlobalVariable } from '@plumber/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { UserFacingError } from '@/errors/user-facing-error'
import { makeHttpError } from '@/test/make-http-error'

import { createPlumberFolder } from '../../common/create-plumber-folder'

const mocks = vi.hoisted(() => ({
  httpPost: vi.fn<IGlobalVariable['http']['post']>(),
  httpGet: vi.fn<IGlobalVariable['http']['get']>(),
}))

vi.mock('@/config/app-env-vars/m365', () => ({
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
    trustedSiteOwnerEmails: new Set([SITE_OWNER_EMAIL]),
  })),
}))

const VICTIM_EMAIL = 'victim@open.gov.sg'
const SITE_OWNER_EMAIL = 'site-owner@open.gov.sg'

const SITE_OWNER_GRANT = {
  id: 'site-owner-grant',
  roles: ['owner'],
  grantedToV2: { user: { email: SITE_OWNER_EMAIL } },
}

const mockExistingFolderWithPermissions = (permissions: unknown[]): void => {
  mocks.httpPost.mockRejectedValueOnce(
    makeHttpError({
      data: { error: { code: 'nameAlreadyExists', message: '' } },
    }),
  )
  mocks.httpGet
    .mockResolvedValueOnce({ data: { id: 'squatted-folder-id', folder: {} } })
    .mockResolvedValueOnce({ data: { value: permissions } })
}

describe('createPlumberFolder folder squatting', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    mocks.httpPost.mockReset()
    mocks.httpGet.mockReset()
    $ = {
      http: { post: mocks.httpPost, get: mocks.httpGet },
      user: { email: VICTIM_EMAIL },
    } as unknown as IGlobalVariable
  })

  it.each([
    {
      name: 'a direct grant to another user',
      permission: {
        id: 'attacker-grant',
        roles: ['owner'],
        grantedToV2: { user: { email: 'attacker@open.gov.sg' } },
      },
    },
    {
      name: 'a direct grant to another user found only via siteUser',
      permission: {
        id: 'attacker-grant',
        roles: ['owner'],
        grantedToV2: {
          siteUser: { loginName: 'i:0#.f|membership|attacker@open.gov.sg' },
        },
      },
    },
    {
      name: 'a sharing link',
      permission: {
        id: 'attacker-link',
        roles: ['write'],
        link: { scope: 'organization', type: 'edit' },
      },
    },
    {
      name: 'a group grant',
      permission: {
        id: 'attacker-group',
        roles: ['write'],
        grantedToV2: { group: { id: 'group-id' } },
      },
    },
    {
      name: 'an inherited site group grant',
      permission: {
        id: 'inherited-grant',
        roles: ['owner'],
        grantedToV2: { siteGroup: { displayName: 'Site Owners' } },
        inheritedFrom: { id: 'root-id' },
      },
    },
    {
      name: 'a sharing link that also names the user',
      permission: {
        id: 'attacker-link',
        roles: ['write'],
        link: { scope: 'users', type: 'edit' },
        grantedToV2: { user: { email: VICTIM_EMAIL } },
      },
    },
    {
      name: 'a sharing link that names a trusted site owner',
      permission: {
        id: 'attacker-link',
        roles: ['write'],
        link: { scope: 'users', type: 'edit' },
        grantedToV2: { user: { email: SITE_OWNER_EMAIL } },
      },
    },
    {
      name: 'an existing-access link that names another user',
      permission: {
        id: 'attacker-link',
        roles: ['read'],
        grantedToIdentitiesV2: [{ user: { email: 'attacker@open.gov.sg' } }],
        grantedToIdentities: [],
        link: { scope: 'existingAccess', type: 'view' },
      },
    },
    {
      name: 'an existing-access link that also grants another user',
      permission: {
        id: 'attacker-link',
        roles: ['read'],
        link: { scope: 'existingAccess', type: 'view' },
        grantedToV2: { user: { email: 'attacker@open.gov.sg' } },
      },
    },
    {
      name: "a login name that only ends with a trusted site owner's email",
      permission: {
        id: 'attacker-grant',
        roles: ['owner'],
        grantedToV2: {
          siteUser: { loginName: `i:0#.f|membership|x${SITE_OWNER_EMAIL}` },
        },
      },
    },
  ])(
    'rejects an existing folder with $name, before inviting the user',
    async ({ permission }) => {
      mockExistingFolderWithPermissions([
        {
          id: 'victim-grant',
          roles: ['owner'],
          grantedToV2: { user: { email: VICTIM_EMAIL } },
        },
        SITE_OWNER_GRANT,
        permission,
      ])

      await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
        UserFacingError,
      )
      // The invite is the only other POST. Skipping it keeps the folder unbound.
      expect(mocks.httpPost).toHaveBeenCalledOnce()
    },
  )

  it.each([
    { name: 'no permissions', permissions: [] },
    {
      name: 'only a trusted site owner grant',
      permissions: [SITE_OWNER_GRANT],
    },
    {
      name: 'only a read grant to the user',
      permissions: [
        {
          id: 'victim-read-grant',
          roles: ['read'],
          grantedToV2: { user: { email: VICTIM_EMAIL } },
        },
      ],
    },
    {
      name: 'only an inherited site group grant',
      permissions: [
        {
          id: 'inherited-grant',
          roles: ['owner'],
          grantedToV2: { siteGroup: { displayName: 'Site Owners' } },
          inheritedFrom: { id: 'root-id' },
        },
      ],
    },
  ])(
    "rejects an existing folder without the user's own grant: $name",
    async ({ permissions }) => {
      mockExistingFolderWithPermissions(permissions)

      await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
        UserFacingError,
      )
      expect(mocks.httpPost).toHaveBeenCalledOnce()
    },
  )

  it('rejects an existing folder whose permissions span more than one page', async () => {
    mocks.httpPost.mockRejectedValueOnce(
      makeHttpError({
        data: { error: { code: 'nameAlreadyExists', message: '' } },
      }),
    )
    mocks.httpGet
      .mockResolvedValueOnce({
        data: { id: 'squatted-folder-id', folder: {} },
      })
      .mockResolvedValueOnce({
        data: {
          value: [
            {
              id: 'victim-grant',
              roles: ['owner'],
              grantedToV2: { user: { email: VICTIM_EMAIL } },
            },
          ],
          '@odata.nextLink': 'https://graph.microsoft.com/next-page',
        },
      })

    await expect(createPlumberFolder('local-dev', $)).rejects.toThrow(
      UserFacingError,
    )
    expect(mocks.httpPost).toHaveBeenCalledOnce()
  })
})
