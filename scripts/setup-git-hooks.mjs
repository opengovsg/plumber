import { execFileSync } from 'node:child_process'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Copies develop-v2's .githooks into a Plumber-only folder in the git directory and points git at it.
 *
 * A tracked core.hooksPath would run hooks from any checked-out branch, including untrusted PRs.
 */

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

const commonDir = git('rev-parse', '--path-format=absolute', '--git-common-dir')
const target = path.join(commonDir, 'plumber-hooks')

// Reading develop-v2, not HEAD, keeps a feature branch's hooks from running in every worktree.
const hooks = git('ls-tree', '-z', 'refs/remotes/origin/develop-v2:.githooks')
  .split('\0')
  .filter(Boolean)
  .map((entry) => {
    const [meta, name] = entry.split('\t')
    return { type: meta.split(' ')[1], sha: meta.split(' ')[2], name }
  })
  .filter((entry) => entry.type === 'blob')

// Building a complete copy first keeps the previous hooks live if anything fails.
const staging = mkdtempSync(path.join(commonDir, 'plumber-hooks-'))
try {
  for (const { sha, name } of hooks) {
    writeFileSync(
      path.join(staging, name),
      execFileSync('git', ['cat-file', 'blob', sha]),
      { mode: 0o755 },
    )
  }
  rmSync(target, { recursive: true, force: true })
  renameSync(staging, target)
} catch (error) {
  rmSync(staging, { recursive: true, force: true })
  throw error
}
// An absolute local path overrides any global core.hooksPath that would hide these hooks.
git('config', '--local', 'core.hooksPath', target)

console.log(`Installed git hooks to ${target}.`)
console.log('Run `git fetch`, then re-run `pnpm run setup:git`, whenever develop-v2 changes .githooks.')
