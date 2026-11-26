import type { FormField } from '@opengovsg/formsg-sdk/dist/types'
import type { IGlobalVariable } from '@plumber/types'
import { describe, expect, it, vi } from 'vitest'

import storeAttachmentInS3 from '../../auth/helpers/store-attachment-in-s3'

const mocks = vi.hoisted(() => ({
  putObject: vi.fn<(typeof import('@/helpers/s3'))['putObject']>(),
}))

vi.mock(import('@/helpers/s3'), () => ({
  ATTACHMENT_TYPE: { TRANSITIVE: 'transitive', TEST: 'test' },
  buildAttachmentTypeTagging:
    vi.fn<(typeof import('@/helpers/s3'))['buildAttachmentTypeTagging']>(),
  COMMON_S3_BUCKET: 'bucket',
  putObject: mocks.putObject,
}))

const formField = {
  _id: 'file1',
  question: 'Upload',
  fieldType: 'attachment',
  answer: '',
} as FormField

describe(storeAttachmentInS3, () => {
  it('throws when the attachment map is missing', async () => {
    await expect(
      storeAttachmentInS3({} as IGlobalVariable, 'submission', formField, null),
    ).rejects.toThrow('FormSG attachment map is missing')
    expect(mocks.putObject).not.toHaveBeenCalled()
  })

  it('returns an empty string when this field has no file', async () => {
    const result = await storeAttachmentInS3(
      {} as IGlobalVariable,
      'submission',
      formField,
      {},
    )

    expect(result).toBe('')
    expect(mocks.putObject).not.toHaveBeenCalled()
  })
})
