import { parseArgs } from 'node:util'

// pnpm forwards a literal `--` from `pnpm run views:push -- --apply`, which parseArgs reads as the end of options.
export function parsePushArgs(argv) {
  const { values } = parseArgs({
    args: argv[0] === '--' ? argv.slice(1) : argv,
    options: {
      apply: { type: 'boolean', default: false },
      only: { type: 'string' },
    },
  })
  return { ...values }
}
