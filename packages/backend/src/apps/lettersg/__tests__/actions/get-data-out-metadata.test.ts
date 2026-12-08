import type { IExecutionStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import getDataOutMetadata from '../../actions/create-letter/get-data-out-metadata'

const mockS3ObjectName = 'letter.pdf'

const mocks = vi.hoisted(() => ({
  parseS3Id: vi.fn(() => ({
    objectName: mockS3ObjectName,
  })),
}))

vi.mock(import('@/helpers/s3'), () => ({
  parseS3Id: mocks.parseS3Id,
}))

const mockDataOut = {
  publicId: '123',
  createdAt: '13 Mar 2024',
  letterLink: 'https://letters.gov.sg/123',
  issuedLetter: '<h1>Goodbye</h1>',
}

describe('Test getDataOutMetadata', () => {
  it('empty data test', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({})
    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata).toBeNull()
  })

  it('attachment key gets converted', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        ...mockDataOut,
        attachment: 's3:test:123/letter.pdf',
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.attachment.label).toStrictEqual('Attachment')
    expect(testMetadata!.attachment.type).toStrictEqual('file')
    expect(testMetadata!.attachment.displayedValue).toStrictEqual(
      mockS3ObjectName,
    )
  })

  it('default keys remain untouched', async () => {
    const testExecutionStep = fromPartial<IExecutionStep>({
      dataOut: {
        ...mockDataOut,
      },
    })

    const testMetadata = await getDataOutMetadata(testExecutionStep)
    expect(testMetadata!.publicId.label).toStrictEqual('publicId')
  })
})
