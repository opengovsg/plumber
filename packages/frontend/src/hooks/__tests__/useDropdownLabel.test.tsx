// @vitest-environment jsdom
import {
  ApolloClient,
  ApolloLink,
  ApolloProvider,
  InMemoryCache,
  Observable,
} from '@apollo/client'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GET_DYNAMIC_DATA } from '@/graphql/queries/get-dynamic-data'
import useDropdownLabel from '@/hooks/useDropdownLabel'

const Label = () => (
  <>
    {useDropdownLabel({
      stepId: 'step-1',
      sourceKey: 'listTables',
      sourceParameters: { fileId: 'file-1' },
      value: 'table-1',
    }) ?? 'none'}
  </>
)

describe('useDropdownLabel', () => {
  beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
  afterEach(() => vi.unstubAllGlobals())

  it('follows the dropdown options without ever fetching them', async () => {
    const request = vi.fn<(operationName: string) => void>()

    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        request(operation.operationName)

        return Observable.of({ data: { getDynamicData: [] } })
      }),
    })

    const container = document.createElement('div')
    const root = createRoot(container)

    const loadOptions = (name: string) =>
      act(async () => {
        client.writeQuery({
          query: GET_DYNAMIC_DATA,
          variables: {
            stepId: 'step-1',
            key: 'listTables',
            parameters: { fileId: 'file-1' },
          },
          data: { getDynamicData: [{ name, value: 'table-1' }] },
        })
      })

    await act(async () =>
      root.render(
        <ApolloProvider client={client}>
          <Label />
        </ApolloProvider>,
      ),
    )
    expect(container.textContent).toBe('none')

    await loadOptions('AttendeeTable')
    expect(container.textContent).toBe('AttendeeTable')

    await loadOptions('GuestTable')
    expect(container.textContent).toBe('GuestTable')

    await act(async () => {
      await client.refetchQueries({ include: [GET_DYNAMIC_DATA] })
    })
    expect(request).not.toHaveBeenCalled()

    await act(async () => root.unmount())
  })
})
