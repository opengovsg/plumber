import { useQuery } from '@apollo/client'
import { useEffect, useState } from 'react'
import { z } from 'zod'

import type { GetStartPipesQuery } from '@/graphql/__generated__/graphql'
import {
  GET_START_PIPES,
  SEARCH_START_PIPES,
} from '@/graphql/queries/ai-builder/get-start-pipes'

export const useDebounced = <T>(value: T, delayMs = 250): T => {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)

    return () => clearTimeout(timer)
  }, [value, delayMs])

  return debounced
}

export type PipeNode = { id: string; name: string; active: boolean }

const toPipeNodes = (data: GetStartPipesQuery | undefined): PipeNode[] => {
  return (data?.getFlows?.edges ?? []).flatMap((edge) => {
    const node = edge?.node

    if (!node?.id || node.name == null) {
      return []
    }

    return [{ id: node.id, name: node.name, active: node.active === true }]
  })
}

const formOptionsResponseSchema = z.object({
  data: z.array(z.object({ name: z.string(), value: z.string() })),
})

export type FormOption = z.infer<
  typeof formOptionsResponseSchema
>['data'][number]

/** Loads the user's forms when `isActive` becomes true, until one load succeeds. */
export const useFormOptions = (isActive: boolean) => {
  const [forms, setForms] = useState<FormOption[]>([])
  const [isLoaded, setIsLoaded] = useState(false)
  const [isError, setIsError] = useState(false)

  useEffect(() => {
    if (!isActive || isLoaded) {
      return
    }

    const controller = new AbortController()
    fetch('/api/connections?appKey=formsg', {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Fetch failed: ${res.status}`)
        }

        return formOptionsResponseSchema.parse(await res.json())
      })
      .then((json) => {
        if (controller.signal.aborted) {
          return
        }

        setForms(json.data)
        setIsError(false)
        setIsLoaded(true)
      })
      .catch(() => {
        if (controller.signal.aborted) {
          return
        }

        // Leaves isLoaded false, so the next open tries again.
        setIsError(true)
      })

    return () => controller.abort()
  }, [isActive, isLoaded])

  return { forms, isLoaded, isError }
}

export const formListEmptyText = ({
  isLoaded,
  isError,
}: {
  isLoaded: boolean
  isError: boolean
}): string => {
  if (isLoaded) {
    return 'No forms match your search.'
  }

  return isError
    ? 'Could not load your forms. Close and reopen to try again.'
    : 'Loading…'
}

/**
 * Reports whether the user has draft pipes to continue.
 *
 * A failed check counts as having pipes, so a transient error does not hide pipe search.
 */
export const useStartPipes = (isEnabled: boolean) => {
  const { data, error } = useQuery(GET_START_PIPES, {
    skip: !isEnabled,
    fetchPolicy: 'cache-and-network',
  })

  const pipes = toPipeNodes(data)
  const isUnknown = data === undefined && error !== undefined

  return {
    pipes,
    hasPipes: pipes.length > 0 || isUnknown,
    isPipeCheckDone: !isEnabled || data !== undefined || error !== undefined,
  }
}

/** Searches the user's pipes while `isActive` is true. */
export const usePipeSearch = (isActive: boolean, query: string) => {
  const debouncedQuery = useDebounced(query.trim())

  const { data, loading } = useQuery(SEARCH_START_PIPES, {
    skip: !isActive,
    variables: { name: debouncedQuery || undefined },
    fetchPolicy: 'cache-and-network',
  })

  return { pipes: toPipeNodes(data), loading }
}
