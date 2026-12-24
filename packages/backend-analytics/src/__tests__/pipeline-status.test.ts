import { access, mkdtemp, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { parquetReadObjects } from 'hyparquet'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { localDirCompletionStore } from '../completion-stores'
import {
  COMPLETION_PREFIX,
  completionKey,
  type DayCompletion,
  readJobState,
  startKey,
} from '../day-completion'
import { EXECUTION_HISTORY_START } from '../execution-tables'
import { localDirSink } from '../export-silver-tables'
import {
  readPipelineStatus,
  toPipelineStatusRow,
  writePipelineStatus,
} from '../pipeline-status'
import { addSgtDays } from '../sgt-day'

vi.mock('../logger')

const CHECKED_AT = new Date('2026-12-02T17:30:00.000Z')

const day = (day: string, version = 1, full = false): DayCompletion => ({
  day,
  version,
  full,
})

const stateOf = (job: string, completions: DayCompletion[], start?: string) =>
  readJobState([
    ...completions.map((completion) => completionKey(job, completion)),
    ...(start ? [startKey(job, start)] : []),
  ])

describe('toPipelineStatusRow', () => {
  it('starts history after the latest gap', () => {
    const state = stateOf('execution_daily', [
      day('2023-04-01'),
      day('2026-11-28'),
      day('2026-11-29', 2),
      day('2026-11-30'),
    ])

    expect(
      toPipelineStatusRow('execution_daily', state, CHECKED_AT),
    ).toStrictEqual({
      table_name: 'execution_daily',
      data_through: '2026-11-30',
      history_from: '2026-11-28',
      has_all_history: false,
      checked_at: CHECKED_AT,
    })
  })

  it('covers all history once the run reaches a full copy', () => {
    const state = stateOf('flow_step', [
      day('2026-11-24', 1, true),
      day('2026-11-25'),
      day('2026-11-26'),
    ])

    expect(toPipelineStatusRow('flow_step', state, CHECKED_AT)).toMatchObject({
      data_through: '2026-11-26',
      history_from: null,
      has_all_history: true,
    })
  })

  it('covers all history once the run reaches the first execution day', () => {
    const state = stateOf(
      'execution_step_daily',
      [EXECUTION_HISTORY_START, '2023-04-02', '2023-04-03'].map((d) => day(d)),
    )

    expect(
      toPipelineStatusRow('execution_step_daily', state, CHECKED_AT),
    ).toMatchObject({
      data_through: '2023-04-03',
      history_from: null,
      has_all_history: true,
    })
  })

  it('keeps execution history partial when it stops after the first day', () => {
    const state = stateOf('execution_daily', [
      day('2023-04-02'),
      day('2023-04-03'),
    ])

    expect(
      toPipelineStatusRow('execution_daily', state, CHECKED_AT),
    ).toMatchObject({
      history_from: '2023-04-02',
      has_all_history: false,
    })
  })

  it('keeps execution history partial when its only day is before the first day', () => {
    const state = stateOf('execution_daily', [day('2023-03-31')])

    expect(
      toPipelineStatusRow('execution_daily', state, CHECKED_AT),
    ).toMatchObject({
      history_from: '2023-03-31',
      has_all_history: false,
    })
  })

  it('leaves a table without a known first day partial at its first day', () => {
    const state = stateOf('mutation_log', [
      day(EXECUTION_HISTORY_START),
      day('2023-04-02'),
    ])

    expect(
      toPipelineStatusRow('mutation_log', state, CHECKED_AT),
    ).toMatchObject({
      history_from: EXECUTION_HISTORY_START,
      has_all_history: false,
    })
  })

  it('ignores a full copy behind a gap', () => {
    const state = stateOf('flow_step', [
      day('2026-11-24', 1, true),
      day('2026-11-26'),
    ])

    expect(toPipelineStatusRow('flow_step', state, CHECKED_AT)).toMatchObject({
      history_from: '2026-11-26',
      has_all_history: false,
    })
  })

  it('reports no data for a job that has only started', () => {
    const state = stateOf('mutation_log', [], '2026-11-10')

    expect(
      toPipelineStatusRow('mutation_log', state, CHECKED_AT),
    ).toMatchObject({
      data_through: null,
      history_from: null,
      has_all_history: false,
    })
  })
})

describe('pipeline status files', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'status-'))
    const sink = localDirSink(dir)
    const body = Buffer.from(JSON.stringify({ outputs: [] }))
    await sink(completionKey('flow_step', day('2026-11-30', 1, true)), body)
    await sink(completionKey('execution_daily', day('2026-11-29')), body)
    await sink(completionKey('execution_daily', day('2026-11-30')), body)
    await sink(`${COMPLETION_PREFIX}empty/.keep`, Buffer.alloc(0))
    // A local export claims its folder with this file. It is not a job.
    await sink(`${COMPLETION_PREFIX}source.json`, body)
    // Version 1 wrote only the bronze mutation log. flow_edit_daily starts at version 2.
    await sink(completionKey('mutation_log', day('2026-11-27', 1)), body)
    await sink(completionKey('mutation_log', day('2026-11-28', 1)), body)
    await sink(completionKey('mutation_log', day('2026-11-29', 3)), body)
    await sink(completionKey('mutation_log', day('2026-11-30', 3)), body)
    // 30 Nov's file changed after its completion file, as when a rewrite stops part-way.
    const output = 'silver/flow_stage/day=2026-11-30.parquet'
    await sink(output, Buffer.from('parquet'))
    await sink(completionKey('flow_stage', day('2026-11-29')), body)
    await sink(
      completionKey('flow_stage', day('2026-11-30')),
      Buffer.from(JSON.stringify({ outputs: [output] })),
    )
    const later = new Date(Date.now() + 60_000)
    await utimes(path.join(dir, output), later, later)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads one row per table, skipping folders and files that are not jobs', async () => {
    const rows = await readPipelineStatus(
      localDirCompletionStore(dir),
      CHECKED_AT,
    )

    expect(
      rows.map(({ table_name, data_through, history_from }) => [
        table_name,
        data_through,
        history_from,
      ]),
    ).toStrictEqual([
      ['execution_daily', '2026-11-30', '2026-11-29'],
      ['flow_edit_daily', '2026-11-30', '2026-11-29'],
      ['flow_stage', '2026-11-29', '2026-11-29'],
      ['flow_step', '2026-11-30', null],
      ['mutation_log', '2026-11-30', '2026-11-27'],
    ])
  })

  it('ends history after a day older than the coverage window that a rewrite left outdated', async () => {
    const sink = localDirSink(dir)
    const outdated = '2026-10-15'
    const output = `bronze/execution_backfill/day=${outdated}.parquet`
    await sink(output, Buffer.from('parquet'))

    for (let d = '2026-10-10'; d <= '2026-11-30'; d = addSgtDays(d, 1)) {
      const outputs = d === outdated ? [output] : []
      await sink(
        completionKey('execution_backfill', day(d)),
        Buffer.from(JSON.stringify({ outputs })),
      )
    }

    const later = new Date(Date.now() + 60_000)
    await utimes(path.join(dir, output), later, later)

    const rows = await readPipelineStatus(
      localDirCompletionStore(dir),
      CHECKED_AT,
    )

    expect(rows).toContainEqual(
      expect.objectContaining({
        table_name: 'execution_backfill',
        history_from: '2026-10-16',
      }),
    )
  })

  it('keeps a row for a job whose only completion file is outdated', async () => {
    await localDirSink(dir)(
      completionKey('execution_inflight', day('2026-11-30')),
      Buffer.from(
        JSON.stringify({
          outputs: ['silver/execution_inflight/day=2026-11-30.parquet'],
        }),
      ),
    )

    const rows = await readPipelineStatus(
      localDirCompletionStore(dir),
      CHECKED_AT,
    )

    expect(rows).toContainEqual(
      expect.objectContaining({
        table_name: 'execution_inflight',
        data_through: null,
        history_from: null,
        has_all_history: false,
      }),
    )
  })

  it('does not write the rows once the export is aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(
      writePipelineStatus({
        sink: localDirSink(dir),
        store: localDirCompletionStore(dir),
        now: CHECKED_AT,
        signal: controller.signal,
      }),
    ).rejects.toThrow()
    await expect(
      access(path.join(dir, 'silver/pipeline_status/current.parquet')),
    ).rejects.toThrow()
  })

  it('writes the rows to silver for PostHog', async () => {
    await writePipelineStatus({
      sink: localDirSink(dir),
      store: localDirCompletionStore(dir),
      now: CHECKED_AT,
    })

    const file = await readFile(
      path.join(dir, 'silver/pipeline_status/current.parquet'),
    )

    const rows = await parquetReadObjects({
      file: file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    })

    expect(rows).toContainEqual(
      expect.objectContaining({
        table_name: 'execution_daily',
        data_through: '2026-11-30',
        history_from: '2026-11-29',
        has_all_history: false,
      }),
    )
  })
})
