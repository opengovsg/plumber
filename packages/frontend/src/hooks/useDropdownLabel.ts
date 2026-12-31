import { useApolloClient } from '@apollo/client'
import type { IJSONObject } from '@plumber/types'
import { useSyncExternalStore } from 'react'
import { z } from 'zod'

import { GET_DYNAMIC_DATA } from '@/graphql/queries/get-dynamic-data'

interface UseDropdownLabelParams {
  stepId: string
  /** The dynamic data key of the dropdown's source. */
  sourceKey: string
  /** The dropdown's source parameters, for one that depends on another field. */
  sourceParameters?: IJSONObject
  value: string
}

const optionsSchema = z
  .array(z.object({ name: z.string(), value: z.string() }))
  .catch([])

/**
 * Finds the label of a selected dropdown option.
 *
 * IMPORTANT: this only reads what the dropdown already fetched, because
 * another fetch can call Microsoft Graph. `useQuery` is not safe here, since
 * refetching GET_DYNAMIC_DATA by name also refetches `cache-only` queries. The
 * variables must match the ones `useDynamicData` sends.
 */
const useDropdownLabel = ({
  stepId,
  sourceKey,
  sourceParameters,
  value,
}: UseDropdownLabelParams): string | null => {
  const client = useApolloClient()

  const query = {
    query: GET_DYNAMIC_DATA,
    variables: {
      stepId,
      key: sourceKey,
      ...(sourceParameters && { parameters: sourceParameters }),
    },
  }

  const getLabel = (): string | null => {
    const option = optionsSchema
      .parse(client.readQuery(query)?.getDynamicData)
      .find((option) => option.value === value)

    return option?.name.trim() || null
  }

  return useSyncExternalStore(
    (onChange) =>
      client.cache.watch({ ...query, optimistic: false, callback: onChange }),
    getLabel,
    getLabel,
  )
}

export default useDropdownLabel
