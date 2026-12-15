import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ERROR_LINE = /^(src\/[^(]+)\((\d+),\d+\): error (TS\d+): (.*)$/

/** Parses `tsc --noEmit` output into `{ file, line, code, message }` records. */
export const parseTypeErrors = (output) =>
  output.split('\n').flatMap((line) => {
    const match = ERROR_LINE.exec(line.trim())

    return match
      ? [
          {
            file: match[1],
            line: Number(match[2]),
            code: match[3],
            message: match[4],
          },
        ]
      : []
  })

/**
 * Returns errors in `after` that are not in `before`.
 *
 * Compares by file, code and message, because formatting can move line numbers.
 */
export const newTypeErrors = (before, after) => {
  const remaining = new Map()

  for (const { file, code, message } of before) {
    const key = `${file}\u0000${code}\u0000${message}`
    remaining.set(key, (remaining.get(key) ?? 0) + 1)
  }

  return after.filter(({ file, code, message }) => {
    const key = `${file}\u0000${code}\u0000${message}`
    const left = remaining.get(key) ?? 0
    remaining.set(key, left - 1)

    return left <= 0
  })
}

const mentions = (text, name) =>
  Boolean(name) && new RegExp(`\\b${name.replaceAll('$', '\\$')}\\b`).test(text)

/**
 * Maps new type errors to the typed mocks that caused them.
 *
 * An error that names no typed mock leaves every typed mock in its file untyped.
 */
export const sitesToSkip = ({ repoRoot, packageDir, errors, applied }) => {
  const skip = new Set()

  for (const error of errors) {
    const file = `${packageDir}/${error.file}`
    const lines = readFileSync(join(repoRoot, file), 'utf8').split('\n')
    const window = lines
      .slice(Math.max(0, error.line - 3), error.line + 2)
      .join('\n')
    const inFile = applied.filter((a) => a.file === file)
    let hits = inFile.filter((a) => mentions(lines[error.line - 1], a.name))

    if (hits.length === 0) {
      hits = inFile.filter(
        (a) => window.includes(a.type) || mentions(window, a.name),
      )
    }

    for (const a of hits.length > 0 ? hits : inFile) {
      skip.add(a.site)
    }
  }

  return skip
}
