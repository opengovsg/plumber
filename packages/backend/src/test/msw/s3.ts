import { http, HttpResponse } from 'msw'

// Integration tests set this to an https host, so no real S3 runs.
const S3_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://localhost:9000'

const XML_HEADERS = { 'content-type': 'application/xml' }

const DELETE_KEY_PATTERN = /<Key>(?<key>[^<]*)<\/Key>/gu

const decodeXmlText = (text: string) =>
  text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')

const encodeXmlText = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// The client uses path-style URLs: /<bucket>/<key>.
const parseObjectPath = (url: URL) => {
  const [bucket = '', ...keyParts] = url.pathname.slice(1).split('/')

  return {
    bucket: decodeURIComponent(bucket),
    key: keyParts.map((part) => decodeURIComponent(part)).join('/'),
  }
}

const objectId = (bucket: string, key: string) => `${bucket}/${key}`

/**
 * Answers the S3 calls Plumber makes with an in-memory store.
 *
 * Supports PutObject, GetObject and DeleteObjects. Objects are keyed by `<bucket>/<key>`.
 */
export const mockS3 = () => {
  const objects = new Map<string, Uint8Array>()

  const handlers = [
    http.put(`${S3_ENDPOINT}/*`, async ({ request }) => {
      const { bucket, key } = parseObjectPath(new URL(request.url))
      objects.set(
        objectId(bucket, key),
        new Uint8Array(await request.arrayBuffer()),
      )

      return new HttpResponse(null, { headers: { ETag: '"etag"' } })
    }),

    http.get(`${S3_ENDPOINT}/*`, ({ request }) => {
      const { bucket, key } = parseObjectPath(new URL(request.url))
      const data = objects.get(objectId(bucket, key))

      if (data === undefined) {
        return new HttpResponse(
          `<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message><Key>${encodeXmlText(key)}</Key></Error>`,
          { status: 404, headers: XML_HEADERS },
        )
      }

      return new HttpResponse(data, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(data.byteLength),
        },
      })
    }),

    http.post(`${S3_ENDPOINT}/*`, async ({ request }) => {
      const url = new URL(request.url)

      if (!url.searchParams.has('delete')) {
        return new HttpResponse(null, { status: 501 })
      }

      const { bucket } = parseObjectPath(url)
      const body = await request.text()

      const keys = [...body.matchAll(DELETE_KEY_PATTERN)].map((match) =>
        decodeXmlText(match.groups?.key ?? ''),
      )

      for (const key of keys) {
        objects.delete(objectId(bucket, key))
      }

      const deleted = keys
        .map((key) => `<Deleted><Key>${encodeXmlText(key)}</Key></Deleted>`)
        .join('')

      return new HttpResponse(
        `<?xml version="1.0" encoding="UTF-8"?><DeleteResult>${deleted}</DeleteResult>`,
        { headers: XML_HEADERS },
      )
    }),
  ]

  return { handlers, objects }
}
