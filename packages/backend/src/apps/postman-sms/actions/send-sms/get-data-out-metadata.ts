import type { IDataOutMetadata } from '@plumber/types'

const getDataOutMetadata = async (): Promise<IDataOutMetadata> =>
  ({
    message: {
      createdAt: {
        label: 'Message Creation Time',
      },
      id: {
        label: 'Message ID',
      },
    },
  }) satisfies IDataOutMetadata

export default getDataOutMetadata

// Example dataOut:
// {
//   createdAt: '2024-01-29T17:39:35.574+08:00',
//   id: 'message_abcd-efgh'
// }
