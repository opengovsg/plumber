import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import posthog from '@posthog/rollup-plugin'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, loadEnv } from 'vite'
import viteTsconfigPaths from 'vite-tsconfig-paths'

import { failOnLeakedNodeBuiltins } from './vite-config-utils.ts'

// @plumber/shared is CommonJS, so its `require('luxon')` would otherwise bundle a second luxon.
const luxonEsm = join(
  dirname(createRequire(import.meta.url).resolve('luxon')),
  '../../src/luxon.js',
)

// https://vitejs.dev/config/
export default ({ mode }: { mode: string }) => {
  process.env = { ...process.env, ...loadEnv(mode, process.cwd(), '') }

  // `pnpm run dev` assigns ports in linked worktrees. The main checkout keeps 3000/3001.
  const backendPort = process.env.DEV_BACKEND_PORT || '3000'
  const frontendPort = Number(process.env.DEV_FRONTEND_PORT) || 3001
  const backendTarget = `http://localhost:${backendPort}`

  const uploadSourceMaps = Boolean(
    process.env.POSTHOG_API_KEY && process.env.POSTHOG_PROJECT_ID,
  )

  return defineConfig({
    plugins: [
      react(),
      viteTsconfigPaths(),
      failOnLeakedNodeBuiltins(),
      posthog({
        personalApiKey: process.env.POSTHOG_API_KEY ?? '',
        projectId: process.env.POSTHOG_PROJECT_ID ?? '',
        host: process.env.POSTHOG_HOST,
        sourcemaps: {
          enabled: uploadSourceMaps,
          deleteAfterUpload: true,
          releaseName: 'plumber-frontend',
          // Docker turns an unset RELEASE_VERSION build arg into an empty string.
          releaseVersion: process.env.RELEASE_VERSION || undefined,
        },
      }),
    ],
    resolve: {
      alias: [{ find: /^luxon$/, replacement: luxonEsm }],
    },
    define: {
      // Docker turns an unset APP_VERSION build arg into an empty string.
      'import.meta.env.APP_VERSION': JSON.stringify(
        process.env.APP_VERSION || 'dev',
      ),
    },
    build: {
      // disable inline images since we don't allow them in csp
      assetsInlineLimit: 0,
      // PostHog uploads and deletes maps when credentials are available. 'hidden'
      // omits sourceMappingURL comments while retaining maps for credential-less builds.
      sourcemap: 'hidden',
    },
    // Vite serves linked workspace packages as-is in dev, and the browser cannot run CommonJS.
    optimizeDeps: {
      include: ['@plumber/shared'],
    },
    server: {
      open: `http://localhost:${frontendPort}`,
      port: frontendPort,
      // Fail loudly if an assigned worktree port is taken. Stay lenient for
      // plain dev so vite can auto-pick a free port as before.
      strictPort: Boolean(process.env.DEV_FRONTEND_PORT),
      proxy: {
        '/graphql': {
          target: backendTarget,
          changeOrigin: true,
          secure: false,
        },
        '/api': {
          target: backendTarget,
          changeOrigin: true,
          secure: false,
        },
        '/apps': {
          target: backendTarget,
          changeOrigin: true,
          secure: false,
        },
        '/admin/queues': {
          target: backendTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
  })
}
