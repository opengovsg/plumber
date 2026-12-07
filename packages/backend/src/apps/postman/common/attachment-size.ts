import { MAX_TOTAL_ATTACHMENT_SIZE_MB } from '@plumber/shared'

import { SES_MAX_EMAIL_SIZE_MB } from './constants'

// Matched by name in getSesErrorStatus.
export class AttachmentSizeExceededError extends Error {
  constructor() {
    super(`Total attachment size exceeds ${MAX_TOTAL_ATTACHMENT_SIZE_MB}MB`)
    this.name = 'AttachmentSizeExceededError'
  }
}

// Separate from AttachmentSizeExceededError because the body and tables can
// push the email over the limit while the attachments are within theirs.
// Matched by name in getSesErrorStatus.
export class EmailSizeExceededError extends Error {
  constructor() {
    super(`Email size exceeds ${SES_MAX_EMAIL_SIZE_MB}MB`)
    this.name = 'EmailSizeExceededError'
  }
}
