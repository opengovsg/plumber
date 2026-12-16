import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  chmodSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  assertPromptsRepo,
  changedFiles,
  commitAndPush,
  compareVersions,
  fastForwardToMain,
  formatContent,
  formatMeta,
  getPushBlocker,
  hasConflictMarkers,
  isVersionFile,
  listPrompts,
  listVersions,
  listVersionsAtRef,
  mainRef,
  parseArgs,
  promptDir,
  readAtRef,
  takeNextVersion,
  threeWayMerge,
  versionPaths,
} from './prompt-files.mjs'

const run = (cwd, ...args) => {
  execFileSync(
    'git',
    ['-c', 'user.email=dev@example.com', '-c', 'user.name=Dev', ...args],
    { cwd, stdio: 'ignore' },
  )
}

/**
 * Creates a bare origin with chat v1 and v2 on main, and a clone of it.
 */
const withPromptsRepo = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompts-'))

  try {
    const origin = join(dir, 'origin.git')
    const seed = join(dir, 'seed')
    const clone = join(dir, 'clone')
    run(dir, 'init', '--bare', '--initial-branch=main', origin)
    run(dir, 'clone', origin, seed)
    mkdirSync(join(seed, 'aiBuilder/chat'), { recursive: true })

    for (const version of [1, 2]) {
      writeFileSync(
        join(seed, `aiBuilder/chat/v${version}.md`),
        `v${version}\n`,
      )
      writeFileSync(join(seed, `aiBuilder/chat/v${version}.meta.json`), '{}\n')
    }

    run(seed, 'add', '.')
    run(seed, 'commit', '-m', 'seed')
    run(seed, 'push', 'origin', 'HEAD:main')
    run(dir, 'clone', origin, clone)
    fn(clone, origin)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('parses flags, -m and the prompt name', () => {
  const args = parseArgs([
    'push',
    'chat',
    '-m',
    'Tighten tone',
    '--project',
    'pairAction',
    '--renumber',
  ])

  assert.equal(args.command, 'push')
  assert.equal(args.name, 'chat')
  assert.equal(args.message, 'Tighten tone')
  assert.equal(args.project, 'pairAction')
  assert.equal(args.renumber, true)
  assert.equal(parseArgs(['status']).project, undefined)
  assert.throws(() => parseArgs(['sync', '--project=other']))
  assert.throws(() => parseArgs(['sync', '--project']), /--project/u)
})

test('keeps Langfuse folders in the path and rejects escapes', () => {
  assert.equal(
    promptDir('aiBuilder', 'skills/form', '/root'),
    '/root/aiBuilder/skills/form',
  )
  assert.throws(() => promptDir('aiBuilder', '../../etc', '/root'))
  assert.throws(() => promptDir('aiBuilder', '.', '/root'))
  assert.equal(
    promptDir('aiBuilder', '..notes', '/root'),
    '/root/aiBuilder/..notes',
  )
  assert.deepEqual(versionPaths('/p', 3, 'chat'), {
    content: '/p/v3.json',
    meta: '/p/v3.meta.json',
  })
})

test('lists versions numerically and prompts inside Langfuse folders', () => {
  const root = mkdtempSync(join(tmpdir(), 'prompts-'))

  try {
    const chat = join(root, 'aiBuilder/chat')
    const harness = join(root, 'aiBuilder/chat-eval-harness')
    const skill = join(root, 'aiBuilder/skills/form')

    for (const dir of [chat, harness, skill]) {
      mkdirSync(dir, { recursive: true })
    }

    for (const file of ['v10.md', 'v9.md', 'v10.meta.json', 'notes.txt']) {
      writeFileSync(join(chat, file), '')
    }

    writeFileSync(join(harness, 'v1.json'), '[]')
    writeFileSync(join(skill, 'v1.md'), '')

    assert.deepEqual(listVersions(chat), [
      { version: 9, type: 'text' },
      { version: 10, type: 'text' },
    ])
    assert.deepEqual(listVersions(harness), [{ version: 1, type: 'chat' }])
    assert.deepEqual(listVersions(join(root, 'missing')), [])
    assert.deepEqual(listPrompts(root), [
      { project: 'aiBuilder', name: 'chat' },
      { project: 'aiBuilder', name: 'chat-eval-harness' },
      { project: 'aiBuilder', name: 'skills/form' },
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('formats text, chat and metadata files', () => {
  assert.equal(formatContent({ type: 'text', prompt: 'hi' }), 'hi')
  assert.equal(
    formatContent({ type: 'chat', prompt: [{ role: 'system', content: 'x' }] }),
    '[\n  {\n    "role": "system",\n    "content": "x"\n  }\n]\n',
  )
  assert.equal(
    formatMeta({ config: { t: 1 }, commitMessage: 'why', labels: ['x'] }),
    '{\n  "config": {\n    "t": 1\n  },\n  "commitMessage": "why"\n}\n',
  )
  assert.equal(formatMeta({}), '{\n  "config": {},\n  "commitMessage": ""\n}\n')
  assert.match(formatMeta({ basedOn: 211 }), /"basedOn": 211/u)
})

test('compares version lists and reserves distinct free numbers', () => {
  assert.deepEqual(compareVersions([1, 2, 4], [3, 2, 1]), {
    missingInRepo: [3],
    missingInLangfuse: [4],
  })
  const taken = new Set([1, 2, 5])
  assert.equal(takeNextVersion(taken), 6)
  assert.equal(takeNextVersion(taken), 7)
})

test('merges the version that landed first into a draft', () => {
  const labels = ['draft', 'v1', 'v2']

  const clean = threeWayMerge({
    base: 'one\ntwo\nthree\n',
    ours: 'ONE\ntwo\nthree\n',
    theirs: 'one\ntwo\nTHREE\n',
    labels,
  })

  assert.deepEqual(clean, { text: 'ONE\ntwo\nTHREE\n', conflicts: 0 })

  const clash = threeWayMerge({
    base: 'one\n',
    ours: 'mine\n',
    theirs: 'theirs\n',
    labels,
  })

  assert.equal(clash.conflicts, 1)
  assert.equal(hasConflictMarkers(clash.text), true)
  assert.equal(hasConflictMarkers('a <<<<<<< b'), false)
  assert.equal(hasConflictMarkers('Example\n=======\ntext'), false)
  assert.equal(isVersionFile('/p/v12.md'), true)
  assert.equal(isVersionFile('/p/v12.meta.json'), true)
  assert.equal(isVersionFile('/p/.DS_Store'), false)
})

const ready = {
  draft: { version: 3, type: 'text' },
  draftText: 'draft',
  langfuseLatest: 2,
  mainLatest: 2,
  changedPushedFiles: [],
}

test('allows only a draft that is the next version on both sides', () => {
  assert.equal(getPushBlocker(ready), null)
  assert.match(
    getPushBlocker({ ...ready, changedPushedFiles: ['v2.md'] }),
    /read-only/u,
  )
  assert.match(getPushBlocker({ ...ready, draft: null }), /prompt new/u)
  assert.match(
    getPushBlocker({ ...ready, draft: { version: 3, type: 'chat' } }),
    /text/u,
  )
  assert.match(getPushBlocker({ ...ready, langfuseLatest: 3 }), /prompt sync/u)
  assert.match(getPushBlocker({ ...ready, langfuseLatest: 1 }), /--resume/u)
  assert.match(
    getPushBlocker({
      ...ready,
      draftText: '<<<<<<< a\nx\n=======\ny\n>>>>>>> b',
    }),
    /conflict/u,
  )
  assert.equal(getPushBlocker({ ...ready, basedOn: 2 }), null)
  assert.match(getPushBlocker({ ...ready, basedOn: 1 }), /--renumber to merge/u)
  assert.match(
    getPushBlocker({ ...ready, draft: { version: 5, type: 'text' } }),
    /--renumber/u,
  )
})

test('reads versions and changes from a prompts clone', () => {
  withPromptsRepo((repo) => {
    const chat = join(repo, 'aiBuilder/chat')
    assert.doesNotThrow(() => {
      assertPromptsRepo(repo)
    })
    assert.throws(() => {
      assertPromptsRepo(chat)
    }, /clone/u)

    assert.deepEqual(listVersionsAtRef('origin/main', chat, repo), [1, 2])
    assert.deepEqual(
      listVersionsAtRef('origin/main', join(repo, 'x'), repo),
      [],
    )

    assert.deepEqual(changedFiles(chat, repo), [])
    writeFileSync(join(chat, 'v2.md'), 'edited\n')
    writeFileSync(join(chat, 'v3.md'), 'draft\n')
    assert.deepEqual(changedFiles(chat, repo).sort(), [
      join(chat, 'v2.md'),
      join(chat, 'v3.md'),
    ])
  })
})

test('rejects a plain folder and finds main after the first push', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prompts-'))

  try {
    const origin = join(dir, 'origin.git')
    const clone = join(dir, 'clone')
    assert.throws(() => {
      assertPromptsRepo(dir)
    }, /prompts:clone/u)
    run(dir, 'init', '--bare', '--initial-branch=main', origin)
    run(dir, 'clone', origin, clone)
    assert.throws(() => mainRef(clone), /first commit/u)
    writeFileSync(join(clone, 'README.md'), 'prompts\n')
    run(clone, 'add', '.')
    run(clone, 'commit', '-m', 'init')
    run(clone, 'push', 'origin', 'HEAD:main')
    assert.equal(mainRef(clone), 'origin/main')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a rejected push leaves the draft unstaged so a renumber can land', () => {
  withPromptsRepo((repo, origin) => {
    const chat = join(repo, 'aiBuilder/chat')
    const other = `${origin}-other`
    run(join(origin, '..'), 'clone', origin, other)
    writeFileSync(join(other, 'aiBuilder/chat/v3.md'), 'theirs\n')
    run(other, 'add', '.')
    run(other, 'commit', '-m', 'their v3')
    run(other, 'push', 'origin', 'HEAD:main')

    writeFileSync(join(chat, 'v3.md'), 'mine\n')

    const draft = {
      main: 'origin/main',
      message: 'my v3',
      paths: [join(chat, 'v3.md')],
    }

    const commit = (args) => {
      commitAndPush(args, repo)
    }

    const withIdentity = () => {
      run(repo, 'config', 'user.email', 'dev@example.com')
      run(repo, 'config', 'user.name', 'Dev')
    }

    withIdentity()
    assert.throws(() => {
      commit(draft)
    }, /pushed to origin\/main first/u)
    assert.deepEqual(changedFiles(chat, repo), [join(chat, 'v3.md')])

    run(repo, 'fetch', 'origin')
    assert.throws(() => {
      fastForwardToMain('origin/main', 'Retry with --renumber.', repo)
    }, /--renumber/u)
    renameSync(join(chat, 'v3.md'), join(chat, 'v4.md'))
    fastForwardToMain('origin/main', 'unused', repo)
    commit({ ...draft, paths: [join(chat, 'v4.md')] })
    run(repo, 'fetch', 'origin')
    assert.deepEqual(listVersionsAtRef('origin/main', chat, repo), [1, 2, 3, 4])
    assert.equal(readAtRef('origin/main', join(chat, 'v4.md'), repo), 'mine\n')
  })
})

test("reports git's own error when a push fails for a reason other than a race", () => {
  withPromptsRepo((repo, origin) => {
    const hook = join(origin, 'hooks/pre-receive')
    writeFileSync(hook, '#!/bin/sh\necho "main is protected" >&2\nexit 1\n')
    chmodSync(hook, 0o755)
    run(repo, 'config', 'user.email', 'dev@example.com')
    run(repo, 'config', 'user.name', 'Dev')
    const draft = join(repo, 'aiBuilder/chat/v3.md')
    writeFileSync(draft, 'mine\n')
    assert.throws(() => {
      commitAndPush(
        { main: 'origin/main', message: 'v3', paths: [draft] },
        repo,
      )
    }, /git push failed[\s\S]*main is protected/u)
    assert.deepEqual(changedFiles(join(repo, 'aiBuilder/chat'), repo), [draft])
  })
})
