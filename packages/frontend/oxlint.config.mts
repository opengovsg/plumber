import { defineConfig } from 'oxlint'

import rootConfig from '../../oxlint.config.mts'

export default defineConfig({
  extends: [rootConfig],
  plugins: ['import', 'typescript', 'react'],
  settings: {
    ...rootConfig.settings,
    react: {
      version: '18.2.0',
    },
  },
  ignorePatterns: [
    '**/build',
    '**/node_modules',
    '**/*.d.ts',
    '**/graphql/__generated__',
  ],
  rules: {
    'react/display-name': 'off',
    'react/react-in-jsx-scope': 'off',

    'react/rules-of-hooks': 'error',
    'react/exhaustive-deps': 'warn',

    'react/jsx-key': 'error',
    'react/jsx-no-comment-textnodes': 'error',
    'react/jsx-no-duplicate-props': 'error',
    'react/jsx-no-target-blank': 'error',
    'react/jsx-no-undef': 'error',
    'react/no-children-prop': 'error',
    'react/no-danger-with-children': 'error',
    'react/no-direct-mutation-state': 'error',
    'react/no-find-dom-node': 'error',
    'react/no-is-mounted': 'error',
    'react/no-render-return-value': 'error',
    'react/no-string-refs': 'error',
    'react/no-unescaped-entities': 'error',
    'react/no-unknown-property': 'error',
    'react/require-render-return': 'error',
  },
})
