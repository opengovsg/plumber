import { createHash } from 'node:crypto'

export const sha256Hash = (data) =>
  createHash('sha256').update(data).digest('base64')
