export const POSTMAN_ACCEPTED_EXTENSIONS = [
  'txt',
  'asc',
  'avi',
  'bmp',
  'csv',
  'dgn',
  'docx',
  'dwf',
  'dwg',
  'dxf',
  'ent',
  'gif',
  'jpg',
  'jpeg',
  'mpeg',
  'mpg',
  'mpp',
  'odb',
  'odf',
  'odg',
  'ods',
  'pdf',
  'png',
  'pptx',
  'rtf',
  'sxc',
  'sxd',
  'sxi',
  'sxw',
  'tif',
  'tiff',
  'wmv',
  'xlsx',
]

export const POSTMAN_SUPPORTED_ATTACHMENTS_GUIDE_URL =
  'https://postman-v1.guides.gov.sg/email-api-guide/programmatic-email-api/send-email-api/attachments#list-of-supported-attachment-file-types'

// Postman's send email API accepts at most 10 attachments. Sends fall back to
// Postman when the SES rollout flags are off for a recipient.
export const POSTMAN_MAX_ATTACHMENT_COUNT = 10

// SES sends limit message size, not attachment count. The 20MB total limit,
// checked before any download, bounds memory, so this only caps S3 requests.
export const MAX_EMAIL_ATTACHMENT_COUNT = 20
