import { afterEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'

import { getStepVersion } from '../get-step-version'

const APP_WITH_TRANSFORMER = 'm365-excel'
const APP_WITHOUT_TRANSFORMER = 'webhook'

const spyOnGetLatestStepVersion = () => {
  const { stepTransformer } = apps[APP_WITH_TRANSFORMER]

  if (!stepTransformer) {
    throw new Error(`${APP_WITH_TRANSFORMER} has no stepTransformer`)
  }

  return vi.spyOn(stepTransformer, 'getLatestStepVersion')
}

describe(getStepVersion, () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns 1 when appKey is undefined', () => {
    expect(getStepVersion(undefined, 'someKey')).toBe(1)
  })

  it('returns 1 when key is undefined', () => {
    expect(getStepVersion(APP_WITH_TRANSFORMER, undefined)).toBe(1)
  })

  it('returns 1 when both appKey and key are undefined', () => {
    expect(getStepVersion(undefined, undefined)).toBe(1)
  })

  it('returns 1 when the app does not have a stepTransformer', () => {
    expect(apps[APP_WITHOUT_TRANSFORMER].stepTransformer).toBeUndefined()
    expect(getStepVersion(APP_WITHOUT_TRANSFORMER, 'someKey')).toBe(1)
  })

  it('returns 1 when the app does not exist', () => {
    expect(getStepVersion('nonExistentApp', 'someKey')).toBe(1)
  })

  it('returns the version from stepTransformer.getLatestStepVersion', () => {
    const getLatestStepVersion = spyOnGetLatestStepVersion().mockReturnValue(3)

    expect(getStepVersion(APP_WITH_TRANSFORMER, 'someKey')).toBe(3)
    expect(getLatestStepVersion).toHaveBeenCalledWith('someKey')
  })
})
