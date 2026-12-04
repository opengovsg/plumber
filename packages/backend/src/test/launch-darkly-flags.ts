import type { IJSONValue } from '@plumber/types'

import { launchDarklyTestData } from '@/helpers/launch-darkly-test-data'

const flagKeysSet = new Set<string>()

export const setLdFlag = async (key: string, value: IJSONValue) => {
  flagKeysSet.add(key)
  await launchDarklyTestData.update(
    launchDarklyTestData.flag(key).valueForAll(value),
  )
}

// Plumber's LaunchDarkly user keys are emails (see getLdFlagValue).
export const setLdFlagOnlyForUsers = async (
  key: string,
  userKeys: string[],
) => {
  flagKeysSet.add(key)

  const flag = launchDarklyTestData
    .flag(key)
    .booleanFlag()
    .variationForAll(false)

  for (const userKey of userKeys) {
    flag.variationForUser(userKey, true)
  }

  await launchDarklyTestData.update(flag)
}

export const setLdFlags = async (flags: Record<string, IJSONValue>) => {
  for (const [key, value] of Object.entries(flags)) {
    await setLdFlag(key, value)
  }
}

// TestData has no reset, so tombstone each flag a test set. Deleted flags evaluate to the fallback value.
export const resetLdFlags = async () => {
  for (const key of flagKeysSet) {
    await launchDarklyTestData.usePreconfiguredFlag({
      key,
      deleted: true,
      version: 0,
    })
  }

  flagKeysSet.clear()
}
