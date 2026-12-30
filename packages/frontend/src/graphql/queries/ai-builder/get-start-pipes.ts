import { graphql } from '@/graphql/__generated__'

// Only drafts the user can edit, because the chat refuses published and view-only pipes.
export const GET_START_PIPES = graphql(`
  query GetStartPipes {
    getFlows(limit: 10, offset: 0, active: false, editableOnly: true) {
      edges {
        node {
          id
          name
          active
        }
      }
    }
  }
`)

export const SEARCH_START_PIPES = graphql(`
  query SearchStartPipes($name: String) {
    getFlows(
      limit: 30
      offset: 0
      name: $name
      active: false
      editableOnly: true
    ) {
      edges {
        node {
          id
          name
          active
        }
      }
    }
  }
`)
