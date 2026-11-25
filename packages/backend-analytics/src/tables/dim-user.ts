import { BaseUser } from '@plumber/backend-models'
import type { Knex } from 'knex'
import { z } from 'zod'

import {
  emailDomain,
  loadAgencyMapping,
  resolveAgency,
  UNCLASSIFIED,
} from '../agency/agency-mapping'
import type { AgencyMapping } from '../agency/agency-mapping'
import logger from '../logger'
import type { SgtDayWindow } from '../sgt-day'
import type { SilverChangeTable } from '../silver-change-tables'
import { firstApprovedTransferJoin, flowCreatorSql } from './flow-creator'
import { pageById } from './page-by-id'

export const DIM_USER_PAGE_SIZE = 50_000

const dimUserSqlRowSchema = z.object({
  user_id: z.string(),
  email: z.string(),
  is_verified: z.boolean(),
  signup_at: z.date(),
  updated_at: z.date(),
  last_login_at: z.date().nullable(),
  deleted_at: z.date().nullable(),
})

type DimUserSqlRow = z.infer<typeof dimUserSqlRowSchema>

export type DimUserRow = DimUserSqlRow & {
  agency: string | null
  agency_name: string | null
  agency_category: string
  is_internal: boolean
}

// Only facts about the person. Activity milestones are derived in PostHog views from the fact tables.
// is_verified: an OTP request creates the user row before the email is proven, and last_login_at
// only exists from 19 Nov 2024. Creating any pipe, deleted or not, also proves the account.
const VERIFIED_CREATORS_SQL = `
  SELECT DISTINCT ${flowCreatorSql('fl')} AS user_id
  FROM flows fl
  ${firstApprovedTransferJoin('fl')}
`

type UserWithVerification = BaseUser & { isVerified: boolean }

export function toDimUserSqlRow(user: UserWithVerification): unknown {
  return {
    user_id: user.id,
    email: user.email,
    is_verified: user.isVerified,
    signup_at: user.createdAt,
    updated_at: user.updatedAt,
    last_login_at: user.lastLoginAt ?? null,
    deleted_at: user.deletedAt,
  }
}

type DomainCounts = Map<string, number>

function countDomain(counts: DomainCounts, domain: string): void {
  counts.set(domain, (counts.get(domain) ?? 0) + 1)
}

function sortedCounts(counts: DomainCounts) {
  return [...counts.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([domain, verifiedUsers]) => ({ domain, verifiedUsers }))
}

export function addAgency(
  rows: DimUserSqlRow[],
  mapping: AgencyMapping,
): DimUserRow[] {
  const unclassified: DomainCounts = new Map()
  const fallback: DomainCounts = new Map()

  const result = rows.map((row) => {
    const domain = emailDomain(row.email)
    const resolved = domain ? resolveAgency(mapping, domain) : null

    if (domain && row.is_verified) {
      if (!resolved) {
        countDomain(unclassified, domain)
      } else if (resolved.matchedDomain !== domain) {
        countDomain(fallback, `${domain} -> ${resolved.matchedDomain}`)
      }
    }

    return {
      ...row,
      agency: resolved?.agency.canonical ?? null,
      agency_name: resolved?.agency.agency_name ?? null,
      agency_category: resolved?.agency.category ?? UNCLASSIFIED,
      is_internal: resolved?.agency.category === 'ogp',
    }
  })

  // Unverified accounts are left out, so typo sign-ups do not crowd the list.
  logger.info({
    event: 'analytics.agency.unclassified',
    domains: sortedCounts(unclassified),
  })
  logger.info({
    event: 'analytics.agency.fallback',
    domains: sortedCounts(fallback),
  })

  return result
}

// A user's first pipe flips is_verified without touching their row. A transfer keeps the creator, so only creation counts.
const CREATED_PIPE_ON_DAY_SQL = `users.id IN (
  SELECT ${flowCreatorSql('fl')}
  FROM flows fl
  ${firstApprovedTransferJoin('fl')}
  WHERE fl.created_at >= ? AND fl.created_at < ?
)`

function fetchUserPage(
  db: Knex,
  window: SgtDayWindow | null,
  afterId: string,
  pageSize: number,
) {
  const query = BaseUser.query(db)
    .withSoftDeleted()
    .select(
      'users.id',
      'users.email',
      'users.created_at',
      'users.updated_at',
      'users.last_login_at',
      'users.deleted_at',
      db.raw(
        '(users.last_login_at IS NOT NULL OR f.user_id IS NOT NULL) AS is_verified',
      ),
    )
    .leftJoin(
      db.raw(`(${VERIFIED_CREATORS_SQL}) AS f`),
      'f.user_id',
      'users.id',
    )
    .where('users.id', '>', afterId)
    .orderBy('users.id')
    .limit(pageSize)

  // IMPORTANT: a nested where callback starts a builder without withSoftDeleted, which hides deleted users.
  if (window) {
    query.whereRaw(
      `((users.updated_at >= ? AND users.updated_at < ?) OR ${CREATED_PIPE_ON_DAY_SQL})`,
      [window.start, window.end, window.start, window.end],
    )
  }

  return query.castTo<UserWithVerification[]>()
}

export async function* fetchDimUserPages(
  db: Knex,
  window: SgtDayWindow | null,
  mapping: AgencyMapping,
  pageSize = DIM_USER_PAGE_SIZE,
): AsyncGenerator<DimUserRow[]> {
  for await (const users of pageById<UserWithVerification>(
    (afterId, size) => fetchUserPage(db, window, afterId, size),
    pageSize,
  )) {
    const rows = z.array(dimUserSqlRowSchema).parse(users.map(toDimUserSqlRow))
    yield addAgency(rows, mapping)
  }
}

/**
 * Users whose row changed, or who created their first pipe, on the day. A user's current state is their row with the latest day, then updated_at.
 *
 * IMPORTANT: a direct write to users skips updated_at. Re-baseline with --full after one.
 */
export function createDimUserTable(
  getMapping: () => AgencyMapping = loadAgencyMapping,
): SilverChangeTable<DimUserRow> {
  return {
    name: 'dim_user',
    // IMPORTANT: bump on any change to the agency files, or unchanged users keep their old agency. dim-user.test.ts enforces it.
    version: 1,
    columns: {
      user_id: 'STRING',
      email: 'STRING',
      agency: 'STRING',
      agency_name: 'STRING',
      agency_category: 'STRING',
      is_internal: 'BOOLEAN',
      is_verified: 'BOOLEAN',
      signup_at: 'TIMESTAMP',
      updated_at: 'TIMESTAMP',
      last_login_at: 'TIMESTAMP',
      deleted_at: 'TIMESTAMP',
    },
    fetchPages: (db, window) => fetchDimUserPages(db, window, getMapping()),
  }
}

export const dimUserTable = createDimUserTable()
