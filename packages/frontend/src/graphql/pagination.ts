import type { FieldPolicy, Reference } from '@apollo/client'

type KeyArgs = FieldPolicy<unknown>['keyArgs']

export type TEdge<TNode> =
  | {
      node: TNode
    }
  | Reference

export interface TPageInfo {
  currentPage: number
  totalCount: number
}

export type TExisting<TNode> = Readonly<{
  edges: TEdge<TNode>[]
  pageInfo: TPageInfo
}>

export interface TIncoming<TNode> {
  edges: TEdge<TNode>[]
  pageInfo: TPageInfo
}

export type CustomFieldPolicy<TNode> = FieldPolicy<
  TExisting<TNode> | null,
  TIncoming<TNode> | null,
  TIncoming<TNode> | null
>

const makeEmptyData = <TNode>(): TExisting<TNode> => ({
  edges: [],
  pageInfo: {
    currentPage: 1,
    totalCount: 0,
  },
})

function offsetLimitPagination<TNode = Reference>(
  keyArgs: KeyArgs = false,
): CustomFieldPolicy<TNode> {
  return {
    keyArgs,
    merge(existing, incoming, { args }) {
      if (!existing) {
        existing = makeEmptyData<TNode>()
      }

      if (!incoming || incoming === null) {
        return existing
      }

      const existingEdges = existing?.edges || []
      const incomingEdges = incoming.edges || []

      if (args) {
        const newEdges = [...existingEdges, ...incomingEdges]

        return {
          pageInfo: incoming.pageInfo,
          edges: newEdges,
        }
      }

      return existing
    },
  }
}

export default offsetLimitPagination
