/**
 * Adds inferred type parameters to `vi.fn()` mocks flagged by `vitest/require-mock-type-parameters`.
 *
 * Usage (from the repo root, after `nvm use`):
 *   node tools/codemods/infer-mock-types/run.mjs [packageDir...]
 *   node tools/codemods/infer-mock-types/run.mjs --report [packageDir...]
 *
 * Defaults to packages/backend, packages/backend-analytics, packages/backend-archive and packages/frontend.
 * --report classifies the flagged mocks and restores the files afterwards.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  newTypeErrors,
  parseTypeErrors,
  sitesToSkip,
} from './lib/attribute.mjs'
import { inferMockTypes } from './lib/infer.mjs'

const RULE = 'require-mock-type-parameters'
const MAX_PASSES = 5
const repoRoot = resolve(import.meta.dirname, '../../..')
const args = process.argv.slice(2)
const report = args.includes('--report')
const packageDirs = args.filter((a) => !a.startsWith('--'))

if (packageDirs.length === 0) {
  packageDirs.push(
    'packages/backend',
    'packages/backend-analytics',
    'packages/backend-archive',
    'packages/frontend',
  )
}

const log = (message) => process.stdout.write(`${message}\n`)

const run = (command, commandArgs, cwd) =>
  spawnSync(command, commandArgs, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 512,
  })

// oxlint prints `file:line:col: message [Error/vitest(rule)]` in unix format.
const flaggedSites = (dirs) => {
  const { stdout } = run('npx', ['oxlint', '-f', 'unix', ...dirs], repoRoot)

  return stdout.split('\n').flatMap((line) => {
    const match = /^(.+?):(\d+):(\d+): .*vitest\((.+?)\)\]$/.exec(line)

    return match && match[4] === RULE
      ? [{ file: match[1], line: Number(match[2]), col: Number(match[3]) }]
      : []
  })
}

const typeErrors = (dir) =>
  parseTypeErrors(run('pnpm', ['run', 'typecheck'], join(repoRoot, dir)).stdout)

const sites = flaggedSites(packageDirs)

log(`${sites.length} flagged vi.fn() mocks`)

const originals = new Map(
  [...new Set(sites.map((s) => s.file))].map((f) => [
    f,
    readFileSync(join(repoRoot, f), 'utf8'),
  ]),
)

const restore = () => {
  for (const [file, text] of originals) {
    writeFileSync(join(repoRoot, file), text)
  }
}

if (report) {
  // Typing every mock and typechecking shows which ones the tests' mock values do not fit.
  const applied = []
  const untyped = []
  const totals = {}

  for (const dir of packageDirs) {
    const before = typeErrors(dir)
    const result = inferMockTypes({
      repoRoot,
      packageDir: dir,
      sites: sites.filter((s) => s.file.startsWith(`${dir}/`)),
      skip: new Set(),
    })
    const conflicts = sitesToSkip({
      repoRoot,
      packageDir: dir,
      errors: newTypeErrors(before, typeErrors(dir)),
      applied: result.applied,
    })
    restore()

    for (const [reason, n] of Object.entries(result.stats)) {
      totals[reason] = (totals[reason] ?? 0) + n
    }

    totals['typed but rejected by typecheck'] =
      (totals['typed but rejected by typecheck'] ?? 0) + conflicts.size
    applied.push(
      ...result.applied.map((a) => ({ ...a, rejected: conflicts.has(a.site) })),
    )
    untyped.push(...result.untyped)
  }

  const reportPath = join(tmpdir(), 'infer-mock-types-report.json')
  writeFileSync(reportPath, JSON.stringify({ applied, untyped }, null, 2))
  log(JSON.stringify(totals, null, 2))
  log(`details: ${reportPath}`)
  process.exit(0)
}

const baselines = new Map(packageDirs.map((dir) => [dir, typeErrors(dir)]))
const skip = new Set()

for (let pass = 1; pass <= MAX_PASSES; pass++) {
  restore()

  const applied = packageDirs.flatMap(
    (dir) =>
      inferMockTypes({
        repoRoot,
        packageDir: dir,
        sites: sites.filter((s) => s.file.startsWith(`${dir}/`)),
        skip,
      }).applied,
  )

  execFileSync('npx', ['oxfmt', '--write', ...originals.keys()], {
    cwd: repoRoot,
    stdio: 'ignore',
  })
  let added = 0

  for (const dir of packageDirs) {
    const errors = newTypeErrors(baselines.get(dir), typeErrors(dir))

    for (const site of sitesToSkip({
      repoRoot,
      packageDir: dir,
      errors,
      applied,
    })) {
      added += skip.has(site) ? 0 : 1
      skip.add(site)
    }
  }

  log(
    `pass ${pass}: typed ${applied.length - added}, left untyped for type errors ${skip.size}`,
  )

  if (added === 0) {
    // A wrapped declaration needs a blank line before the next statement (anti-slop/require-readable-spacing).
    const spacing = run(
      'npx',
      ['oxlint', '-f', 'unix', ...originals.keys()],
      repoRoot,
    )
      .stdout.split('\n')
      .map((line) =>
        /^(.+?):(\d+):\d+: .*require-readable-spacing\)\]$/.exec(line),
      )
      .filter(Boolean)

    for (const [file, lines] of Map.groupBy(spacing, (m) => m[1])) {
      const text = readFileSync(join(repoRoot, file), 'utf8').split('\n')

      for (const line of lines.map((m) => Number(m[2])).sort((a, b) => b - a)) {
        text.splice(line - 1, 0, '')
      }

      writeFileSync(join(repoRoot, file), text.join('\n'))
    }

    execFileSync('npx', ['oxfmt', '--write', ...originals.keys()], {
      cwd: repoRoot,
      stdio: 'ignore',
    })
    log('done: no new type errors')
    process.exit(0)
  }
}

log(
  `stopped after ${MAX_PASSES} passes with type errors left; files are in their last state`,
)

process.exit(1)
