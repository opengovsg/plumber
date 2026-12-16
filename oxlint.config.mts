import { defineConfig } from 'oxlint'
import antiSlop from 'ultracite/oxlint/anti-slop'
import core from 'ultracite/oxlint/core'
import { jsPluginSettings, selectJsPlugins } from 'ultracite/oxlint/js-plugins'
import landmines from 'ultracite/oxlint/landmines'
import playwright from 'ultracite/oxlint/playwright'
import react from 'ultracite/oxlint/react'
import shadcn from 'ultracite/oxlint/shadcn'
import vitest from 'ultracite/oxlint/vitest'

const jsPlugins = selectJsPlugins(['github', 'react-doctor'])

export default defineConfig({
  env: {
    ...core.env,
    builtin: true,
    es2020: true,
    node: true,
  },
  extends: [
    core,
    react,
    vitest,
    playwright,
    jsPlugins,
    shadcn,
    landmines,
    antiSlop,
  ],
  ignorePatterns: [
    ...core.ignorePatterns,
    '**/.build',
    '**/build',
    '**/dist',
    '**/node_modules',
    '**/*.d.ts',
    '**/coverage',
    '**/graphql/__generated__',
  ],
  jsPlugins: [
    ...jsPlugins.jsPlugins,
    ...shadcn.jsPlugins,
    ...landmines.jsPlugins,
    './scripts/oxlint-property-tests.mjs',
  ],
  options: { typeAware: true },
  settings: jsPluginSettings,
  plugins: ['import', 'typescript'],
  rules: {
    // AGENTS.md requires comments that explain the WHY.
    'landmines-style/no-comments': 'off',
    'no-inline-comments': 'off',
    // Explicit return types help clarity, per the repo's code standards.
    'landmines-types/no-explicit-return-types': 'off',
    // Conflicts with promise-function-async on synchronous implementations of Promise-typed interfaces.
    'require-await': 'off',
    // React components use PascalCase filenames, which these rules reject.
    'unicorn/filename-case': 'off',
    'github/filenames-match-regex': 'off',
    // Tests live in __tests__ directories.
    'landmines-structure/test-file-names': 'off',
    'landmines-structure/colocated-tests': 'off',
    // Unit tests mock modules by design. no-test-doubles covers integration tests.
    'anti-slop/no-module-mocking': 'off',
    // Its auto-fix type-checks mock factories against the real module, and partial mocks fail typecheck.
    'vitest/prefer-import-in-mock': 'off',
    // Too noisy for the existing codebase: 2,354 assertions with no autofix.
    'anti-slop/require-safety-comment-for-type-assertion': 'off',
    curly: 'error',
    'no-console': [
      'warn',
      {
        allow: ['warn', 'error'],
      },
    ],
    'no-unused-vars': [
      'warn',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
      },
    ],
    'import/newline-after-import': 'error',
    'import/no-duplicates': 'error',
    'typescript/ban-ts-comment': 'error',
    'no-array-constructor': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-namespace': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-unnecessary-type-constraint': 'error',
    'typescript/no-unsafe-function-type': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    'prefer-rest-params': 'error',
    'prefer-spread': 'error',
    'no-case-declarations': 'error',
    'no-empty': 'error',
    'no-fallthrough': 'error',
    'no-inner-declarations': 'error',
    'no-prototype-builtins': 'error',
    'no-regex-spaces': 'error',
    'typescript/no-duplicate-enum-values': 'error',
    'typescript/no-extra-non-null-assertion': 'error',
    'typescript/no-misused-new': 'error',
    'typescript/no-non-null-asserted-optional-chain': 'error',
    'typescript/no-this-alias': 'error',
    'typescript/no-unsafe-declaration-merging': 'error',
    'no-unused-expressions': 'error',
    'typescript/no-wrapper-object-types': 'error',
    'typescript/prefer-as-const': 'error',
    'typescript/prefer-namespace-keyword': 'error',
    'typescript/triple-slash-reference': 'error',
    'for-direction': 'error',
    'no-async-promise-executor': 'error',
    'no-compare-neg-zero': 'error',
    'no-cond-assign': 'error',
    'no-constant-condition': 'error',
    'no-control-regex': 'error',
    'no-debugger': 'error',
    'no-delete-var': 'error',
    'no-dupe-else-if': 'error',
    'no-duplicate-case': 'error',
    'no-empty-character-class': 'error',
    'no-empty-pattern': 'error',
    'no-ex-assign': 'error',
    'no-extra-boolean-cast': 'error',
    'no-global-assign': 'error',
    'no-invalid-regexp': 'error',
    'no-irregular-whitespace': 'error',
    'no-loss-of-precision': 'error',
    'no-misleading-character-class': 'error',
    'no-nonoctal-decimal-escape': 'error',
    'no-self-assign': 'error',
    'no-shadow-restricted-names': 'error',
    'no-sparse-arrays': 'error',
    'no-unsafe-finally': 'error',
    'no-unsafe-optional-chaining': 'error',
    'no-unused-labels': 'error',
    'no-useless-backreference': 'error',
    'no-useless-catch': 'error',
    'no-useless-escape': 'error',
    'require-yield': 'error',
    'use-isnan': 'error',
    'valid-typeof': 'error',
  },
  overrides: [
    {
      files: ['**/*.property.test.ts', '**/*.property.itest.ts'],
      rules: {
        'plumber/require-property-assert': 'error',
      },
    },
    {
      // The vitest preset sets its rules in a test-file override. Turning one off needs a matching override that lists the plugin.
      files: vitest.overrides[0].files,
      plugins: ['vitest'],
      rules: {
        // toBeFalsy() also passes for undefined, null, 0 and '', so it loosens toBe(false).
        'vitest/prefer-to-be-falsy': 'off',
        // toBeTruthy() also passes for 1, 'a' and {}, so it loosens toBe(true).
        'vitest/prefer-to-be-truthy': 'off',
      },
    },
    {
      // A missing value makes the test fail anyway, so `!` in tests only skips a redundant guard.
      files: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/*.itest.ts',
        '**/__tests__/**',
      ],
      rules: {
        'typescript/no-non-null-assertion': 'off',
      },
    },
    {
      // The preset re-enables this for route-based pages/ folders. Plumber's pages/ folder is not file-routed.
      files: ['**/pages/**/*.{js,jsx,mjs,mts,ts,tsx}'],
      rules: {
        'github/filenames-match-regex': 'off',
      },
    },
    {
      // Ratchet: these files predate the rule. Remove a file once it passes so the list only shrinks.
      files: [
        'packages/backend/src/apps/m365-excel/__tests__/actions/get-table-rows.itest.ts',
        'packages/backend/src/apps/tiles/__tests__/actions/find-multiple-row.itest.ts',
        'packages/backend/src/apps/tiles/__tests__/actions/find-single-row.itest.ts',
        'packages/backend/src/apps/tiles/__tests__/actions/update-row.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/create-step.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/delete-step.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/delete-uploaded-file.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/duplicate-branch.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/duplicate-flow.critical.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/execute-step.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/flow-collaborator-events.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/generate-presigned-post.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/replace-connection-credentials.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/retry-execution-step.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/update-flow-transfer-status.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/verify-connection.itest.ts',
        'packages/backend/src/graphql/__tests__/mutations/verify-otp.itest.ts',
        'packages/backend/src/helpers/__tests__/generate-error-email.itest.ts',
        'packages/backend/src/models/__tests__/flow-connections.itest.ts',
        'packages/backend/src/services/__tests__/action.itest.ts',
        'packages/backend/src/services/__tests__/db-retry.itest.ts',
        'packages/backend/src/services/__tests__/test-step.itest.ts',
        'packages/backend/src/services/mcp/__tests__/create-flow-with-steps.itest.ts',
        'packages/backend/src/services/mcp/__tests__/execute-step.itest.ts',
        'packages/backend/src/services/mcp/__tests__/get-dynamic-data.itest.ts',
        'packages/backend/src/services/mcp/__tests__/list-columns.itest.ts',
        'packages/backend/src/services/mcp/__tests__/list-connections.itest.ts',
        'packages/backend/src/services/mcp/__tests__/register-connection.itest.ts',
        'packages/backend/src/services/mcp/__tests__/unpublish-pipe.itest.ts',
        'packages/backend/src/services/mcp/__tests__/update-step-parameters.itest.ts',
        'packages/backend/src/workers/__tests__/action.enqueue-jobs.itest.ts',
        'packages/backend/src/workers/__tests__/action.itest.ts',
        'packages/backend/src/workers/__tests__/flow.itest.ts',
        'packages/backend/src/workers/__tests__/m365-batch.itest.ts',
      ],
      rules: {
        'landmines-testing/no-test-doubles': 'off',
      },
    },
    {
      // Unit tests and shared mock helpers replace dependencies by design. Integration tests (*.itest.ts) keep the rule.
      files: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/*.mock.ts',
        '**/*-mock.ts',
        'packages/backend/src/test/spy-on-*.ts',
        'packages/backend/test/mock-*.ts',
      ],
      rules: {
        'landmines-testing/no-test-doubles': 'off',
      },
    },
    {
      files: ['**/*.ts', '**/*.tsx'],
      rules: {
        'no-unused-vars': [
          'error',
          {
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
          },
        ],
      },
    },
    {
      files: [
        'packages/backend/src/reconciler.ts',
        'packages/backend/src/services/reconciler/**/*.ts',
      ],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              '@/worker',
              '@/server',
              '@/app',
              '@/helpers/check-worker-readiness',
            ],
            patterns: ['@/workers/**', '**/workers/**'],
          },
        ],
      },
    },
    {
      files: ['packages/backend-analytics/src/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'luxon',
                message: 'Use the Singapore day helpers in sgt-day.ts.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/backend-analytics/src/sgt-day.ts'],
      rules: {
        'no-restricted-imports': 'off',
      },
    },
    {
      // Tooling outside packages/ doesn't ship, so untyped values there carry no product risk.
      files: ['tools/**', 'scripts/**', '.pi/**'],
      rules: {
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
        'typescript/no-unsafe-type-assertion': 'off',
        'typescript/strict-boolean-expressions': 'off',
      },
    },
  ],
})
