/**
 * Rewrites test `value as unknown as T` chains flagged by `anti-slop/no-chained-type-assertions` to `fromPartial<T>(value)`.
 *
 * Usage (from the repo root, after `nvm use`):
 *   node tools/codemods/from-partial/run.mjs [packageDir...]
 *
 * Defaults to packages/backend, packages/backend-analytics, packages/backend-archive and packages/frontend.
 * Each package needs `@total-typescript/shoehorn` as a dev dependency.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  newTypeErrors,
  parseTypeErrors,
} from '../infer-mock-types/lib/attribute.mjs'
import { rewriteChains } from './lib/transform.mjs'

const RULE = 'no-chained-type-assertions'
const MAX_PASSES = 6
const TEST_FILE = /\.(?:test|itest)\.tsx?$|\/__tests__\/|\/test\//u

const FLAGGED_LINE =
  /^(?<file>.+?):(?<line>\d+):(?<col>\d+): .*anti-slop\((?<rule>.+?)\)\]$/u

const repoRoot = path.resolve(import.meta.dirname, '../../..')
const ts = createRequire(path.join(repoRoot, 'package.json'))('typescript')
const packageDirs = process.argv.slice(2)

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
    encoding: 'utf-8',
    maxBuffer: 1024 * 1024 * 512,
  })

const flaggedSites = (dirs) => {
  const { stdout } = run('npx', ['oxlint', '-f', 'unix', ...dirs], repoRoot)

  return stdout.split('\n').flatMap((line) => {
    const groups = FLAGGED_LINE.exec(line)?.groups

    if (!groups || groups.rule !== RULE || !TEST_FILE.test(groups.file)) {
      return []
    }

    const { file, line: lineText, col } = groups

    return [
      {
        file,
        line: Number(lineText),
        col: Number(col),
        site: `${file}:${lineText}:${col}`,
      },
    ]
  })
}

const typeErrors = (dir) =>
  parseTypeErrors(
    run('pnpm', ['run', 'typecheck'], path.join(repoRoot, dir)).stdout,
  )

const sites = flaggedSites(packageDirs)
const sitesByFile = Map.groupBy(sites, (s) => s.file)

log(`${sites.length} flagged chains in ${sitesByFile.size} test files`)

const originals = new Map(
  [...sitesByFile.keys()].map((f) => [
    f,
    readFileSync(path.join(repoRoot, f), 'utf-8'),
  ]),
)

const rewriteAll = (skip) => {
  const applied = []
  const kept = []

  for (const [file, fileSites] of sitesByFile) {
    const result = rewriteChains({
      ts,
      fileName: file,
      text: originals.get(file),
      sites: fileSites,
      skip,
    })

    writeFileSync(path.join(repoRoot, file), result.text)
    applied.push(...result.applied.map((a) => ({ ...a, file })))
    kept.push(...result.kept)
  }

  return { applied, kept }
}

// An error inside a rewritten chain blames the innermost chain around it. An error outside every chain blames the whole file.
const sitesToSkip = (dir, errors, applied) => {
  const skip = new Set()

  for (const error of errors) {
    const file = `${dir}/${error.file}`
    const inFile = applied.filter((a) => a.file === file)

    const around = inFile
      .filter((a) => a.startLine <= error.line && error.line <= a.endLine)
      .toSorted((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))

    for (const a of around.length > 0 ? [around[0]] : inFile) {
      skip.add(a.site)
    }
  }

  return skip
}

const baselines = new Map(packageDirs.map((dir) => [dir, typeErrors(dir)]))
const skip = new Set()

for (let pass = 1; pass <= MAX_PASSES; pass += 1) {
  const { applied, kept } = rewriteAll(skip)
  let added = 0

  for (const dir of packageDirs) {
    const errors = newTypeErrors(baselines.get(dir), typeErrors(dir))

    for (const site of sitesToSkip(
      dir,
      errors,
      applied.filter((a) => a.file.startsWith(`${dir}/`)),
    )) {
      added += skip.has(site) ? 0 : 1
      skip.add(site)
    }
  }

  log(
    `pass ${pass}: rewrote ${applied.length - added}, newly rejected by typecheck ${added}`,
  )

  if (added === 0) {
    execFileSync('npx', ['oxfmt', '--write', ...originals.keys()], {
      cwd: repoRoot,
      stdio: 'ignore',
    })
    const reasons = Object.groupBy(kept, (k) => k.reason)
    const reportPath = path.join(tmpdir(), 'from-partial-report.json')
    writeFileSync(
      reportPath,
      JSON.stringify({ applied: applied.map((a) => a.site), kept }, null, 2),
    )
    log(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(reasons).map(([r, list]) => [r, list.length]),
        ),
        null,
        2,
      ),
    )
    log(`done: no new type errors. Details: ${reportPath}`)
    process.exit(0)
  }
}

log(
  `stopped after ${MAX_PASSES} passes with type errors left; files are in their last state`,
)

process.exit(1)
