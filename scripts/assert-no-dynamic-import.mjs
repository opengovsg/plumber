import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// IMPORTANT: Under "module": "nodenext", tsc emits import() as a native ESM
// import instead of require(). tsc cannot check a computed specifier, so a
// missing file extension only fails at runtime.
const distDir = process.argv[2]
if (!distDir) {
  console.error('Usage: node assert-no-dynamic-import.mjs <dist-dir>')
  process.exit(1)
}

// tsc keeps whitespace and comments between `import` and `(` in its output.
// IMPORTANT: Each comment must match in exactly one way. A looser pattern backtracks exponentially.
const DYNAMIC_IMPORT =
  /\bimport\s*(?:(?:\/\*(?:(?!\*\/)[\s\S])*\*\/|\/\/[^\n]*(?:\n|$))\s*)*\(/

const offenders = readdirSync(distDir, { recursive: true })
  .filter((file) => /\.[cm]?js$/.test(file))
  // Vitest runs tests from src, so their compiled copies never execute.
  .filter((file) => !/(__tests__|\.i?test\.[cm]?js$)/.test(file))
  .filter((file) =>
    DYNAMIC_IMPORT.test(readFileSync(join(distDir, file), 'utf8')),
  )

if (offenders.length > 0) {
  console.error(
    `Dynamic import() found in compiled output. Use a static import instead:\n${offenders
      .map((file) => `  ${join(distDir, file)}`)
      .join('\n')}`,
  )
  process.exit(1)
}
