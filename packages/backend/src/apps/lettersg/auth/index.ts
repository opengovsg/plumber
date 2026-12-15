import type { IUserAddedConnectionAuth } from '@plumber/types'

import getConnectionEnvironment from './get-connection-environment'
import getEditableConnectionLabel from './get-editable-connection-label'
import isStillVerified from './is-still-verified'
import verifyCredentials from './verify-credentials'

const auth: IUserAddedConnectionAuth = {
  connectionType: 'user-added' as const,
  supportsConnectionEdit: true,
  getEditableConnectionLabel,
  getConnectionEnvironment,

  fields: [
    {
      key: 'screenName',
      label: 'Label',
      type: 'string' as const,
      required: true,
      readOnly: false,
    },
    {
      key: 'apiKey',
      label: 'API key',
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
    chooseConnectionLabel: 'Connect to LetterSG',
  },
}

export default auth
