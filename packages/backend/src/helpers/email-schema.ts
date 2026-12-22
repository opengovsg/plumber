import { z } from 'zod'

// RFC 5321 caps a mailbox at 254 characters. The 64-character local-part cap
// is skipped so plus-tagged routing addresses still parse.
const MAX_MAILBOX_LENGTH = 254

// zod's default email pattern rejects RFC 5322 local-part characters such as
// `&`, which real addresses use. This widens the local part to the
// email-validator character set and keeps the TLD requirement.
export const MAILBOX_PATTERN =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]*)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/u

export const emailSchema = z
  .email({ pattern: MAILBOX_PATTERN })
  .max(MAX_MAILBOX_LENGTH)
