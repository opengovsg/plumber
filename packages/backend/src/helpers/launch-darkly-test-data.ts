import { integrations } from '@launchdarkly/node-server-sdk'

// Integration tests set flags here. The client only reads it when appConfig.launchDarklyUseTestData is on.
export const launchDarklyTestData = new integrations.TestData()
