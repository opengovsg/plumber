import type { IUserAddedConnectionAuth } from '@plumber/types'

import isStillVerified from './is-still-verified'
import verifyCredentials from './verify-credentials'

const auth: IUserAddedConnectionAuth = {
  connectionType: 'user-added' as const,
  supportsConnectionEdit: true,

  fields: [
    {
      key: 'apiKey',
      label: 'API key from Pair',
      type: 'string' as const,
      required: true,
      readOnly: false,
      clickToCopy: false,
      autoComplete: 'off' as const,
    },
  ],

  verifyCredentials,
  isStillVerified,
  connectionModalLabel: {
    chooseConnectionLabel: 'Choose a Pair assistant',
    addConnectionLabel: 'Add a Pair assistant',
  },
}

export default auth
