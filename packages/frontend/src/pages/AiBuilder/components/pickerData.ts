import { gql, useQuery } from '@apollo/client'
import { useEffect, useState } from 'react'

export const GET_START_PIPES = gql`
  query GetStartPipes {
    getFlows(limit: 10, offset: 0) {
      edges {
        node {
          id
          name
          active
        }
      }
    }
  }
`

export const SEARCH_PIPES_QUERY = gql`
  query SearchStartPipes($name: String) {
    getFlows(limit: 30, offset: 0, name: $name) {
      edges {
        node {
          id
          name
          active
        }
      }
    }
  }
`

export function useDebounced<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export interface PipeNode {
  id: string
  name: string
  active: boolean
}

export const describePipe = (pipe: PipeNode): string | undefined =>
  pipe.active ? 'Published' : undefined

export interface FormOption {
  name: string
  value: string
}

/** Loads the user's forms the first time `isActive` becomes true. */
export function useFormOptions(isActive: boolean) {
  const [forms, setForms] = useState<FormOption[]>([])
  const [isLoaded, setIsLoaded] = useState(false)

  useEffect(() => {
    if (!isActive || isLoaded) {
      return
    }
    const controller = new AbortController()
    fetch('/api/connections?appKey=formsg', {
      credentials: 'include',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : { data: [] }))
      .then((json) => {
        setForms(json.data ?? [])
        setIsLoaded(true)
      })
      .catch(() => {
        // An empty list still offers "Add a new form".
        setIsLoaded(true)
      })
    return () => controller.abort()
  }, [isActive, isLoaded])

  return { forms, isLoaded }
}

/** Searches the user's pipes while `isActive` is true. */
export function usePipeSearch(isActive: boolean, query: string) {
  const debouncedQuery = useDebounced(query.trim())
  const { data, loading } = useQuery<{
    getFlows: { edges: Array<{ node: PipeNode }> }
  }>(SEARCH_PIPES_QUERY, {
    skip: !isActive,
    variables: { name: debouncedQuery || undefined },
    fetchPolicy: 'cache-and-network',
  })
  const pipes = (data?.getFlows?.edges ?? []).map((edge) => edge.node)
  return { pipes, loading }
}
