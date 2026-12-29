import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const config = join(root, 'oxlint.blocking.json')

function lint(filename, source) {
  const directory = mkdtempSync(join(tmpdir(), 'plumber-property-lint-'))
  try {
    const path = join(directory, filename)
    writeFileSync(path, source)
    const result = spawnSync(
      join(root, 'node_modules/.bin/oxlint'),
      ['--config', config, path],
      { cwd: root, encoding: 'utf8' },
    )
    assert.ifError(result.error)
    return { status: result.status, output: result.stdout + result.stderr }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

for (const suffix of ['property.test.ts', 'property.itest.ts']) {
  test(`${suffix} rejects missing assertions and misleading substitutes`, () => {
    for (const source of [
      '',
      '// fc.assert(fc.property(...))',
      "import fc from 'fast-check'\nfc.property(fc.integer(), () => true)",
      'const fc = { assert() {} }\nfc.assert()',
      "import type fc from 'fast-check'\nfc.assert()",
      "import fc from 'fast-check'\nfc.integer()\n;[{ assert() {} }].forEach((fc) => fc.assert())",
      "import fc from 'fast-check'\nfc.integer()\nfunction check() {\n  const fc = { assert() {} }\n  fc.assert()\n}",
    ]) {
      const result = lint(`example.${suffix}`, source)
      assert.equal(result.status, 1, result.output)
      assert.match(result.output, /plumber\(require-property-assert\)/)
    }
  })

  test(`${suffix} accepts default and namespace fast-check imports`, () => {
    for (const declaration of [
      "import fc from 'fast-check'",
      "import * as fc from 'fast-check'",
    ]) {
      const result = lint(
        `example.${suffix}`,
        `${declaration}\n\nfc.assert(fc.property(fc.integer(), (n) => Number.isInteger(n)))`,
      )
      assert.equal(result.status, 0, result.output)
    }
  })
}

for (const suffix of ['test.ts', 'itest.ts', 'ts']) {
  test(`${suffix} does not require property assertions`, () => {
    const result = lint(`example.${suffix}`, 'export const value = 1')
    assert.equal(result.status, 0, result.output)
  })
}
