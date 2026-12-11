import '@fontsource/space-grotesk'
import '@opengovsg/confetti/confetti.css'
import { datadogRum } from '@datadog/browser-rum'
import { MotionConfig } from 'framer-motion'
import { PostHogProvider } from 'posthog-js/react'
import { createRoot } from 'react-dom/client'
import { ErrorBoundary } from 'react-error-boundary'
import { RouterProvider } from 'react-router-dom'

import ApolloProvider from '@/components/ApolloProvider'
import router from '@/components/Router'
import { SurveyProvider } from '@/components/Survey/SurveyProvider'
import ThemeProvider from '@/components/ThemeProvider'
import TimezoneProvider from '@/components/TimezoneProvider'
import appConfig from '@/config/app'
import { AuthenticationProvider } from '@/contexts/Authentication'
import { LaunchDarklyProvider } from '@/contexts/LaunchDarkly'
import posthog, { isPostHogConfigured } from '@/posthog'

const container = document.querySelector('#root')

if (!container) {
  throw new Error('Unable to find root element')
}

const root = createRoot(container)

if (['prod', 'staging'].includes(appConfig.env)) {
  datadogRum.setGlobalContextProperty('team', 'plumber')
  datadogRum.setGlobalContextProperty('product', 'plumber')
  datadogRum.init({
    applicationId: '3bd09f62-dad8-4107-a907-1242dda9ee4d',
    clientToken: 'pubdc3dfc4ab0145729ebc91a19e9fae167',
    site: 'datadoghq.com',
    service: 'plumber',
    // deployed with cloudflare workers
    proxy: 'https://rum-proxy.plumber.gov.sg',
    env: appConfig.env,
    sessionSampleRate: 100,
    sessionReplaySampleRate: 100,
    trackUserInteractions: true,
    trackResources: true,
    trackLongTasks: true,
    defaultPrivacyLevel: 'mask-user-input',
    version: appConfig.version,
    // set tracking consent to not-granted by default
    // only start tracking when user is authenticated
    trackingConsent: 'not-granted' as const,
    enableExperimentalFeatures: ['feature_flags'],
  })
}

root.render(
  <PostHogProvider client={posthog}>
    <ErrorBoundary
      fallback={
        <div role="alert">Something went wrong. Please refresh the page.</div>
      }
      onError={(error) => {
        if (isPostHogConfigured) {
          posthog.captureException(error)
        }
      }}
    >
      <ThemeProvider>
        <MotionConfig reducedMotion="always">
          <ApolloProvider>
            <AuthenticationProvider>
              <TimezoneProvider>
                <LaunchDarklyProvider>
                  <SurveyProvider>
                    <RouterProvider router={router} />
                  </SurveyProvider>
                </LaunchDarklyProvider>
              </TimezoneProvider>
            </AuthenticationProvider>
          </ApolloProvider>
        </MotionConfig>
      </ThemeProvider>
    </ErrorBoundary>
  </PostHogProvider>,
)
