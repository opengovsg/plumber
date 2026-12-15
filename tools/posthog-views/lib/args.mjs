import { parseArgs } from 'node:util'

// pnpm forwards a literal `--` from `pnpm run views:push -- --apply`, which parseArgs reads as the end of options.
export const parsePushArgs = (argv) => {
  const { values } = parseArgs({
    args: argv[0] === '--' ? argv.slice(1) : argv,
    options: {
      apply: { type: 'boolean', default: false },
      only: { type: 'string' },
    },
  })

  // An unset shell variable gives `--only ""`, which would otherwise push every view.
  if (values.only?.trim() === '') {
    throw new Error('--only needs a view name')
  }

  return { ...values }
}
