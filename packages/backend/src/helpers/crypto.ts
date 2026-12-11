import { createHash } from 'node:crypto'

// Hashes a string with SHA256
export const sha256Hash = (data: string | Buffer): string =>
  createHash('sha256').update(data).digest('base64')
