import type { IExecutionStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import getDataOutMetadata from '../../actions/get-case-details/get-data-out-metadata'

const mockObjectName = 'invoice.pdf'

const mocks = vi.hoisted(() => ({
  parseS3Id: vi.fn<(typeof import('@/helpers/s3'))['parseS3Id']>(() => ({
    bucket: 'common-bucket',
    objectKey: `exec/gathersg/case/attach-1/${mockObjectName}`,
    objectName: mockObjectName,
  })),
}))

vi.mock(import('@/helpers/s3'), () => ({
  parseS3Id: mocks.parseS3Id,
}))

const minimalValidDataOut = {
  traceId: 'trace-1',
  data: {
    type: { name: 'Case type', uuid: 'type-uuid-1' },
    fields: {},
    attachments: [
      {
        attachmentUuid: 'attach-1',
        name: 'invoice.pdf',
        mimeType: 'application/octet-stream',
        size: 12,
        s3Id: 's3:common-bucket:exec/gathersg/case/attach-1/invoice.pdf',
      },
    ],
  },
}

describe('get-case-details getDataOutMetadata', () => {
  it('returns null when dataOut is missing', async () => {
    await expect(getDataOutMetadata({} as IExecutionStep)).resolves.toBeNull()
  })

  it('exposes attachment s3Id as file metadata like LetterSG', async () => {
    const step = fromPartial<IExecutionStep>({
      dataOut: minimalValidDataOut,
    })

    const result = await getDataOutMetadata(step)

    expect(result?.data.attachments[0]).toStrictEqual({
      attachmentUuid: { isHidden: true },
      name: { isHidden: true },
      mimeType: { isHidden: true },
      size: { isHidden: true },
      s3Id: {
        type: 'file',
        label: 'invoice.pdf',
        displayedValue: mockObjectName,
      },
    })
    expect(mocks.parseS3Id).toHaveBeenCalledWith(
      's3:common-bucket:exec/gathersg/case/attach-1/invoice.pdf',
    )
  })

  it('omits file metadata when s3Id is absent', async () => {
    const step = fromPartial<IExecutionStep>({
      dataOut: {
        traceId: 'trace-1',
        data: {
          type: { name: 'Case type', uuid: 'type-uuid-1' },
          fields: {},
          attachments: [
            {
              attachmentUuid: 'attach-1',
              name: 'invoice.pdf',
              mimeType: 'application/pdf',
              size: 100,
            },
          ],
        },
      },
    })

    const result = await getDataOutMetadata(step)

    expect(result?.data.attachments[0]).toStrictEqual({
      attachmentUuid: { isHidden: true },
      name: { isHidden: true },
      mimeType: { isHidden: true },
      size: { isHidden: true },
    })
  })

  it('returns empty attachments array when no attachments', async () => {
    const step = fromPartial<IExecutionStep>({
      dataOut: {
        traceId: 'trace-1',
        data: {
          type: { name: 'Case type', uuid: 'type-uuid-1' },
          fields: {},
          attachments: [],
        },
      },
    })

    const result = await getDataOutMetadata(step)

    expect(result?.data.attachments).toStrictEqual([])
  })

  it('hides all fields for legacy record-shaped attachments', async () => {
    const step = fromPartial<IExecutionStep>({
      dataOut: {
        traceId: 'trace-1',
        data: {
          type: { name: 'Case type', uuid: 'type-uuid-1' },
          fields: {},
          attachments: {
            'attach-uuid-1': {
              name: 'invoice.pdf',
              mimeType: 'application/pdf',
              size: 100,
            },
          },
        },
      },
    })

    const result = await getDataOutMetadata(step)

    expect(result?.data.attachments['attach-uuid-1']).toStrictEqual({
      name: { isHidden: true },
      mimeType: { isHidden: true },
      size: { isHidden: true },
    })
  })

  it('skips a malformed attachment and processes the rest', async () => {
    mocks.parseS3Id.mockImplementationOnce(() => {
      throw new Error('invalid s3Id')
    })

    const step = fromPartial<IExecutionStep>({
      dataOut: {
        traceId: 'trace-1',
        data: {
          type: { name: 'Case type', uuid: 'type-uuid-1' },
          fields: {},
          attachments: [
            {
              attachmentUuid: 'attach-bad',
              name: 'bad.pdf',
              mimeType: 'application/pdf',
              size: 100,
              s3Id: 'bad-s3-id',
            },
            {
              attachmentUuid: 'attach-good',
              name: mockObjectName,
              mimeType: 'application/pdf',
              size: 200,
              s3Id: 's3:common-bucket:exec/gathersg/case/attach-good/invoice.pdf',
            },
          ],
        },
      },
    })

    const result = await getDataOutMetadata(step)

    expect(result?.data.attachments).toHaveLength(1)
    expect(result?.data.attachments[0]).toStrictEqual({
      attachmentUuid: { isHidden: true },
      name: { isHidden: true },
      mimeType: { isHidden: true },
      size: { isHidden: true },
      s3Id: {
        type: 'file',
        label: mockObjectName,
        displayedValue: mockObjectName,
      },
    })
  })
})
