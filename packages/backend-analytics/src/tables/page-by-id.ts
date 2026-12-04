export const FIRST_UUID = '00000000-0000-0000-0000-000000000000'

/**
 * Pages rows in id order from a keyset query that returns rows after the given id.
 */
export async function* pageById<Row extends { id: string }>(
  fetchPage: (afterId: string, pageSize: number) => PromiseLike<Row[]>,
  pageSize: number,
): AsyncGenerator<Row[]> {
  let afterId = FIRST_UUID
  for (;;) {
    const page = await fetchPage(afterId, pageSize)
    if (page.length > 0) {
      yield page
    }
    if (page.length < pageSize) {
      return
    }
    afterId = page[page.length - 1].id
  }
}
