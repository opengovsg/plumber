import { beforeEach } from 'vitest'

import { resetLdFlags } from '../src/test/launch-darkly-flags'

beforeEach(async () => {
  await resetLdFlags()
})
