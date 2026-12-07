// Custom API Timeout
export const CUSTOM_API_TIMEOUT = 1000 * 60 // in milliseconds

export const RECURSIVE_WEBHOOK_ERROR =
  'Recursively invoking Plumber webhooks is prohibited.'

export const INVALID_PROTOCOL_ERROR =
  'Please ensure your URL starts with https://.'

export const INVALID_URL_ERROR = 'The URL you are trying to call is invalid.'

export const DISALLOWED_IP_RESOLVED_ERROR =
  'The URL you are trying to call is not allowed.'

export const REDIRECT_STATUS_CODES = [301, 302, 307, 308]
