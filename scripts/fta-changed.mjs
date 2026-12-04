import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

/**
 * Fails when a file changed since the merge base with the base ref exceeds the
 * score_cap in fta.json.
 *
 * Usage: node scripts/fta-changed.mjs [base-ref]
 *
 * Set FTA_REPORT_FILE to also write the results as Markdown, for the CI PR comment.
 */

const baseRef = process.argv[2] ?? 'origin/develop-v2'
const reportFile = process.env.FTA_REPORT_FILE
const { score_cap: scoreCap } = JSON.parse(readFileSync('fta.json', 'utf8'))

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function writeReport(lines) {
  if (reportFile) {
    writeFileSync(reportFile, `## FTA complexity check\n\n${lines.join('\n')}\n`)
  }
}

const mergeBase = git('merge-base', baseRef, 'HEAD')
// Without -z, git quotes and escapes unusual paths (e.g. non-ASCII), so they
// would not match the literal paths FTA reports.
const changedFiles = new Set(
  git('diff', '--name-only', '-z', '--diff-filter=ACMR', mergeBase)
    .split('\0')
    .filter(Boolean),
)

// FTA only analyzes whole directories. A full run takes well under a second.
// The CLI cap is raised so FTA reports every score instead of exiting on the
// first file over fta.json's cap.
const results = JSON.parse(
  execFileSync('fta', ['.', '--json', '--score-cap', '1000'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
)

const changedResults = results
  .filter((result) => changedFiles.has(result.file_name))
  .sort((a, b) => b.fta_score - a.fta_score)

if (changedResults.length === 0) {
  const summary = `No analyzed files changed since ${baseRef}.`
  console.log(summary)
  writeReport([`✅ ${summary}`])
  process.exit(0)
}

for (const { file_name, fta_score, assessment } of changedResults) {
  const marker = fta_score > scoreCap ? '✗' : '✓'
  console.log(
    `${marker} ${fta_score.toFixed(2)}  ${assessment.padEnd(17)}  ${file_name}`,
  )
}

const failures = changedResults.filter((result) => result.fta_score > scoreCap)
const summary =
  failures.length > 0
    ? `${failures.length} changed file(s) exceed the FTA score cap of ${scoreCap}. Split or simplify them.`
    : `All ${changedResults.length} changed file(s) are within the FTA score cap of ${scoreCap}.`

writeReport([
  `${failures.length > 0 ? '❌' : '✅'} ${summary}`,
  '',
  '| | Score | Assessment | File |',
  '| --- | ---: | --- | --- |',
  ...changedResults.map(
    ({ file_name, fta_score, assessment }) =>
      `| ${fta_score > scoreCap ? '❌' : '✅'} | ${fta_score.toFixed(
        2,
      )} | ${assessment} | \`${file_name}\` |`,
  ),
])

if (failures.length > 0) {
  console.error(`\n${summary}`)
  process.exit(1)
}

console.log(`\n${summary}`)
