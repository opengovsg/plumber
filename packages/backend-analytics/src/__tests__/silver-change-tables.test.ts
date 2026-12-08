import { mkdtemp, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { parquetReadObjects } from 'hyparquet'
import type { Knex } from 'knex'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { localDirCompletionStore } from '../completion-stores'
import { readJobState } from '../day-completion'
import type { DayCompletion } from '../day-completion'
import { localDirSink } from '../export-silver-tables'
import { sgtDayWindow } from '../sgt-day'
import type { SgtDayWindow } from '../sgt-day'
import {
  planChangeFiles,
  writeSilverChangeTables,
} from '../silver-change-tables'
import type { SilverChangeTable } from '../silver-change-tables'

vi.mock('../logger')

let dir: string | undefined

afterEach(async () => {
  if (dir) {
    await rm(dir, { recursive: true, force: true })
    dir = undefined
  }
})

describe(planChangeFiles, () => {
  const baseline = { day: '2026-11-08', version: 1, full: true }
  const done = { day: '2026-11-09', version: 1, full: false }

  // No completion file is covered by the writeSilverChangeTables test.
  it.each([
    [
      'a full rewrite',
      [baseline, done],
      true,
      1,
      [{ day: '2026-11-10', full: true }],
    ],
    [
      'a missed night',
      [baseline, done],
      false,
      1,
      [{ day: '2026-11-10', full: false }],
    ],
    [
      'an up-to-date table',
      [baseline, done, { ...done, day: '2026-11-10' }],
      false,
      1,
      [],
    ],
    [
      'a version bump, as a new full copy',
      [baseline, done],
      false,
      2,
      [{ day: '2026-11-10', full: true }],
    ],
    [
      'a full copy over a day an older checkout wrote after the baseline',
      [{ ...baseline, version: 2 }, done],
      false,
      2,
      [{ day: '2026-11-10', full: true }],
    ],
    [
      'a day file when an older version wrote only days before the baseline',
      [
        { ...done, day: '2026-11-07' },
        { ...baseline, version: 2 },
      ],
      false,
      2,
      [
        { day: '2026-11-09', full: false },
        { day: '2026-11-10', full: false },
      ],
    ],
  ])('plans %s', (_case, completions, full, version, expected) => {
    expect(
      planChangeFiles(state(completions), '2026-11-10', full, version),
    ).toStrictEqual(expected)
  })

  it('plans a full copy when a missed day is older than the catch-up window', () => {
    // 11 Nov is missing. Through 20 Nov, catch-up reaches back only to 14 Nov.
    const days = ['2026-11-09', '2026-11-10', '2026-11-12', '2026-11-13']

    const completions = [
      baseline,
      ...days.map((day) => ({ day, version: 1, full: false })),
    ]

    expect(
      planChangeFiles(state(completions), '2026-11-20', false, 1),
    ).toStrictEqual([{ day: '2026-11-20', full: true }])
  })

  it('writes only the missed days that catch-up still reaches', () => {
    const days = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']

    const completions = [
      baseline,
      ...days.map((day) => ({ day, version: 1, full: false })),
    ]

    expect(
      planChangeFiles(state(completions), '2026-11-15', false, 1),
    ).toStrictEqual([
      { day: '2026-11-13', full: false },
      { day: '2026-11-14', full: false },
      { day: '2026-11-15', full: false },
    ])
  })

  it('plans a full copy when a finished day was dropped as outdated', () => {
    const listed = state([baseline, done])
    expect(
      planChangeFiles(
        { ...listed, completions: [baseline] },
        '2026-11-10',
        false,
        1,
      ),
    ).toStrictEqual([{ day: '2026-11-10', full: true }])
  })
})

const state = (completions: DayCompletion[]) =>
  readJobState(
    completions.map(
      ({ day, version, full }) =>
        `bronze/_completion/flow_step/day=${day}.v${version}${full ? '.full' : ''}.json`,
    ),
  )

describe(writeSilverChangeTables, () => {
  it('writes a full first copy, then one file per missed day', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'change-tables-'))
    const windows: (SgtDayWindow | null)[] = []

    const table: SilverChangeTable<{ id: string }> = {
      name: 'flow_step',
      version: 1,
      columns: { id: 'STRING' },
      async *fetchPages(_db, window) {
        windows.push(window)

        // A full copy spans two pages. A day with no change yields none.
        if (!window) {
          yield [{ id: 'step-1' }]
          yield [{ id: 'step-2' }]
        }
      },
    }

    const written: string[] = []
    const sink = localDirSink(dir)

    const write = (yesterday: string) =>
      writeSilverChangeTables({
        db: {} as Knex,
        sink: (key, body) => {
          written.push(
            key
              .replace('silver/flow_step/', '')
              .replace('bronze/_completion/flow_step/', 'completion '),
          )

          return sink(key, body)
        },
        store: localDirCompletionStore(dir!),
        tables: [table],
        yesterday,
      })

    await write('2026-11-08')
    await write('2026-11-10')

    expect(windows).toStrictEqual([
      null,
      sgtDayWindow('2026-11-09'),
      sgtDayWindow('2026-11-10'),
    ])
    // A completion file follows each day's files.
    expect(written).toStrictEqual([
      'completion start=2026-11-08.json',
      'day=2026-11-08.part-1.parquet',
      'day=2026-11-08.parquet',
      'completion day=2026-11-08.v1.full.json',
      'day=2026-11-09.parquet',
      'completion day=2026-11-09.v1.json',
      'day=2026-11-10.parquet',
      'completion day=2026-11-10.v1.json',
    ])

    const file = await readFile(
      path.join(dir, 'silver/flow_step/day=2026-11-08.parquet'),
    )

    await expect(
      parquetReadObjects({
        file: file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      }),
    ).resolves.toStrictEqual([{ day: '2026-11-08', id: 'step-2' }])
  })

  it('redoes a day whose copy failed part-way', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'change-tables-'))
    let fail = true

    const table: SilverChangeTable<{ id: string }> = {
      name: 'flow_step',
      version: 1,
      columns: { id: 'STRING' },
      async *fetchPages() {
        yield [{ id: 'step-1' }]

        if (fail) {
          throw new Error('connection lost')
        }

        yield [{ id: 'step-2' }]
      },
    }

    const store = localDirCompletionStore(dir)

    const listKeys = async () =>
      (await store.list('bronze/_completion/flow_step/'))
        .map((object) => object.key)
        .sort()

    const write = () =>
      writeSilverChangeTables({
        db: {} as Knex,
        sink: localDirSink(dir!),
        store,
        tables: [table],
        yesterday: '2026-11-08',
      })

    await expect(write()).rejects.toThrow('Analytics tables failed: flow_step')
    await expect(listKeys()).resolves.toStrictEqual([
      'bronze/_completion/flow_step/start=2026-11-08.json',
    ])

    fail = false
    await write()
    await expect(listKeys()).resolves.toStrictEqual([
      'bronze/_completion/flow_step/day=2026-11-08.v1.full.json',
      'bronze/_completion/flow_step/start=2026-11-08.json',
    ])
  })

  it('empties a part that a longer failed attempt left behind', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'change-tables-'))
    let pages = [[{ id: 'step-1' }], [{ id: 'step-2' }]]

    const table: SilverChangeTable<{ id: string }> = {
      name: 'flow_step',
      version: 1,
      columns: { id: 'STRING' },
      async *fetchPages() {
        yield* pages
      },
    }

    const sink = localDirSink(dir)
    let failLastFile = true

    const write = () =>
      writeSilverChangeTables({
        db: {} as Knex,
        sink: (key, body) => {
          if (
            failLastFile &&
            key === 'silver/flow_step/day=2026-11-08.parquet'
          ) {
            throw new Error('upload failed')
          }

          return sink(key, body)
        },
        store: localDirCompletionStore(dir!),
        tables: [table],
        yesterday: '2026-11-08',
      })

    await expect(write()).rejects.toThrow('Analytics tables failed: flow_step')
    failLastFile = false
    pages = [[{ id: 'step-1' }, { id: 'step-2' }]]
    await write()

    const rows = async (name: string) => {
      const file = await readFile(path.join(dir!, 'silver/flow_step', name))

      return parquetReadObjects({
        file: file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      })
    }

    expect(await rows('day=2026-11-08.part-1.parquet')).toStrictEqual([])
    expect(await rows('day=2026-11-08.parquet')).toHaveLength(2)

    const completion = await readFile(
      path.join(
        dir,
        'bronze/_completion/flow_step/day=2026-11-08.v1.full.json',
      ),
    )

    expect(JSON.parse(completion.toString()).outputs).toStrictEqual([
      'silver/flow_step/day=2026-11-08.parquet',
      'silver/flow_step/day=2026-11-08.part-1.parquet',
    ])
  })

  it('writes a new full copy after a finished day file changes', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'change-tables-'))
    const fulls: boolean[] = []

    const table: SilverChangeTable<{ id: string }> = {
      name: 'flow_step',
      version: 1,
      columns: { id: 'STRING' },
      async *fetchPages(_db, window) {
        fulls.push(window === null)
        yield [{ id: 'step-1' }]
      },
    }

    const write = (yesterday: string) =>
      writeSilverChangeTables({
        db: {} as Knex,
        sink: localDirSink(dir!),
        store: localDirCompletionStore(dir!),
        tables: [table],
        yesterday,
      })

    await write('2026-11-08')
    await write('2026-11-09')
    // A later write to the 9 Nov file, as an interrupted rewrite leaves it.
    const later = new Date(Date.now() + 60_000)
    await utimes(
      path.join(dir, 'silver/flow_step/day=2026-11-09.parquet'),
      later,
      later,
    )
    await write('2026-11-10')
    // The 10 Nov full copy covers 9 Nov, so the next night is a day file again.
    await write('2026-11-11')

    expect(fulls).toStrictEqual([true, false, true, false])
  })
})
