import { useCallback, useState } from 'react'

const getViewTokenStorageKey = (tableId: string): string =>
  `tile-view-token:${tableId}`

export const useViewToken = (tableId: string) => {
  const [viewToken, setViewToken] = useState<string | null>(() =>
    sessionStorage.getItem(getViewTokenStorageKey(tableId)),
  )

  const storeViewToken = useCallback(
    (token: string) => {
      sessionStorage.setItem(getViewTokenStorageKey(tableId), token)
      setViewToken(token)
    },
    [tableId],
  )

  return { viewToken, storeViewToken }
}
