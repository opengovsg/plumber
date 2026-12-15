import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3'
import type { S3Client } from '@aws-sdk/client-s3'
import { z } from 'zod'

import { COMPLETION_PREFIX } from './day-completion'
import type {
  CompletionStore,
  StoredFile,
  StoredObject,
} from './day-completion'

const isMissingS3Object = (err: unknown): boolean => {
  const { name } = err as { name?: string }

  return name === 'NoSuchKey' || name === 'NotFound'
}

const isMissingFile = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException).code === 'ENOENT'

export const s3CompletionStore = (
  s3Client: S3Client,
  bucket: string,
  signal?: AbortSignal,
): CompletionStore => {
  const options = { abortSignal: signal }

  return {
    list: async (prefix) => {
      const objects: StoredObject[] = []
      let token: string | undefined

      do {
        const page = await s3Client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
          options,
        )

        for (const { Key, LastModified } of page.Contents ?? []) {
          if (Key && LastModified) {
            objects.push({ key: Key, lastModified: LastModified })
          }
        }

        token = page.NextContinuationToken
      } while (token)

      return objects
    },
    read: async (key) => {
      try {
        const object = await s3Client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key }),
          options,
        )

        const bytes = await object.Body?.transformToByteArray()

        return bytes && object.LastModified
          ? { body: Buffer.from(bytes), lastModified: object.LastModified }
          : null
      } catch (error) {
        if (isMissingS3Object(error)) {
          return null
        }

        throw error
      }
    },
    lastModified: async (key) => {
      try {
        const head = await s3Client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: key }),
          options,
        )

        return head.LastModified ?? null
      } catch (error) {
        if (isMissingS3Object(error)) {
          return null
        }

        throw error
      }
    },
  }
}

export const localDirCompletionStore = (dir: string): CompletionStore => {
  const modifiedAt = async (key: string): Promise<Date | null> => {
    try {
      return (await stat(path.join(dir, key))).mtime
    } catch (error) {
      if (isMissingFile(error)) {
        return null
      }

      throw error
    }
  }

  return {
    list: async (prefix) => {
      let names: string[]

      try {
        names = await readdir(path.join(dir, prefix))
      } catch (error) {
        if (isMissingFile(error)) {
          return []
        }

        throw error
      }

      const objects: StoredObject[] = []

      for (const name of names) {
        const key = `${prefix}${name}`
        const lastModified = await modifiedAt(key)

        if (lastModified) {
          objects.push({ key, lastModified })
        }
      }

      return objects
    },
    read: async (key): Promise<StoredFile | null> => {
      try {
        const file = path.join(dir, key)
        // Stat first, so a rewrite between the two calls drops the file instead of trusting it.
        const { mtime } = await stat(file)

        return { body: await readFile(file), lastModified: mtime }
      } catch (error) {
        if (isMissingFile(error)) {
          return null
        }

        throw error
      }
    },
    lastModified: modifiedAt,
  }
}

const exportSourceSchema = z.object({
  appEnv: z.string(),
  host: z.string(),
  database: z.string(),
  // Only the mutation log reads a log group, so a silver export leaves it unset.
  logGroup: z.string().optional(),
})

export type ExportSource = z.infer<typeof exportSourceSchema>

const LOCAL_SOURCE_KEY = `${COMPLETION_PREFIX}source.json`

const describe = ({ appEnv, host, database, logGroup }: ExportSource) =>
  `${appEnv} (${host}/${database}${logGroup ? `, ${logGroup}` : ''})`

/**
 * Ties a local export folder to the database that first wrote it.
 *
 * Completion files say a day is done, not where its rows came from, so a folder reused against another database would skip days.
 */
export const claimLocalExportDir = async (
  dir: string,
  source: ExportSource,
): Promise<void> => {
  const file = path.join(dir, LOCAL_SOURCE_KEY)
  let existing: string | null = null

  try {
    existing = await readFile(file, 'utf-8')
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error
    }
  }

  if (existing === null) {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file, JSON.stringify(source), { mode: 0o600 })

    return
  }

  const claimed = exportSourceSchema.parse(JSON.parse(existing))

  if (
    claimed.appEnv !== source.appEnv ||
    claimed.host !== source.host ||
    claimed.database !== source.database ||
    (claimed.logGroup !== undefined &&
      source.logGroup !== undefined &&
      claimed.logGroup !== source.logGroup)
  ) {
    throw new Error(
      `${dir} holds an export from ${describe(claimed)}, but this run reads ${describe(source)}. Use a new folder.`,
    )
  }

  if (claimed.logGroup === undefined && source.logGroup !== undefined) {
    await writeFile(
      file,
      JSON.stringify({ ...claimed, logGroup: source.logGroup }),
      {
        mode: 0o600,
      },
    )
  }
}
