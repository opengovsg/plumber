import type { IAction, IApp } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import { searchApps } from '../search-apps'

const app = (
  key: string,
  name: string,
  description: string,
  actions: string[],
) =>
  ({
    key,
    name,
    description,
    actions: actions.map((actionName) => ({ name: actionName }) as IAction),
  }) as IApp

const excel = app(
  'm365-excel',
  'M365 Excel',
  'Create, find or update rows in Excel on SharePoint',
  // Same order as the backend, which decides the joined-string score.
  [
    'Create table row',
    'Find table row',
    'Find multiple table rows',
    'Get cell values',
    'Update table row',
    'Write cell values',
  ],
)

const formatter = app(
  'formatter',
  'Formatter',
  'Format dates and text, like 3 days later or all uppercase',
  ['Compare or calculate dates', 'Format date / time', 'Format text'],
)

const tiles = app(
  'tiles',
  'Tiles',
  "Create, find or update rows in Plumber's spreadsheet",
  ['Create row', 'Find single row', 'Find multiple rows', 'Update single row'],
)

const apps = [excel, formatter, tiles]

const search = (query: string) =>
  searchApps(query, apps, (a) => a.actions ?? []).map((a) => a.key)

describe('searchApps', () => {
  it('returns every app in order for an empty query', () => {
    expect(search('')).toStrictEqual(['m365-excel', 'formatter', 'tiles'])
  })

  it.each([
    ['compare dates', 'formatter'],
    ['format text', 'formatter'],
    ['get values', 'm365-excel'],
    ['write val', 'm365-excel'],
  ])('finds an app by one of its action names: %s', (query, appKey) => {
    expect(search(query)).toContain(appKey)
  })

  it('still finds an app by its name', () => {
    expect(search('tiles')[0]).toBe('tiles')
  })

  it('drops apps with no match', () => {
    expect(search('zzzz')).toStrictEqual([])
  })
})
