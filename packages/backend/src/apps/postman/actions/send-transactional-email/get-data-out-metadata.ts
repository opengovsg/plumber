import type { IDataOutMetadata, IExecutionStep } from '@plumber/types'

const getDataOutMetadata = async (
  executionStep: IExecutionStep,
): Promise<IDataOutMetadata | null> => {
  const { dataOut } = executionStep

  if (!dataOut) {
    return null
  }

  const metadata: IDataOutMetadata = {
    subject: {
      label: 'Email subject',
      order: 1,
    },
    body: {
      label: 'Body',
      order: 2,
      type: 'email',
      displayedValue: 'Preview body',
    },
    recipient: {
      label: 'Recipient email(s)',
      order: 3,
      type: 'array',
    },
    status: {
      label: 'Status',
      order: 4,
      type: 'array',
    },
    cc: {
      label: 'CC recipient email(s)',
      order: 5,
      type: 'array',
    },
    from: {
      label: 'Sender',
      order: 6,
    },
    reply_to: {
      label: 'Reply-To email',
      order: 7,
    },
    sendMode: {
      label: 'Sent as',
      order: 8,
      displayedValue:
        dataOut.sendMode === 'combined'
          ? 'One email to all'
          : 'Individual email to each recipient',
    },
    sendModeNote: {
      label: 'Send mode note',
      order: 9,
    },
  }

  return metadata
}

export default getDataOutMetadata
