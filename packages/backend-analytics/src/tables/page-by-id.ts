export const FIRST_UUID = '00000000-0000-0000-0000-000000000000'

/**
 * Pages rows in key order from a keyset query that returns rows after the given key.
 */
export const pageAfter = async function* pageAfter<Row, Key>(
  fetchPage: (after: Key, pageSize: number) => PromiseLike<Row[]>,
  keyOf: (row: Row) => Key,
  first: Key,
  pageSize: number,
): AsyncGenerator<Row[]> {
  let after = first

  for (;;) {
    const page = await fetchPage(after, pageSize)

    if (page.length > 0) {
      yield page
    }

    if (page.length < pageSize) {
      return
    }

    after = keyOf(page[page.length - 1])
  }
}

export const pageById = <Row extends { id: string }>(
  fetchPage: (afterId: string, pageSize: number) => PromiseLike<Row[]>,
  pageSize: number,
): AsyncGenerator<Row[]> =>
  pageAfter(fetchPage, (row) => row.id, FIRST_UUID, pageSize)
