import { ApolloClient } from '@apollo/client'

import appConfig from '@/config/app'

import cache from './cache'
import createLink from './link'

interface CreateClientOptions {
  onError?: (message: string) => void
  token?: string | null
}

export const GRAPHQL_URL = '/graphql'

const client = new ApolloClient({
  cache,
  link: createLink({ uri: GRAPHQL_URL }),
  connectToDevTools: appConfig.isDev,
  defaultOptions: {
    watchQuery: {
      fetchPolicy: 'cache-and-network',
    },
  },
})

export const createClient = (options: CreateClientOptions): typeof client => {
  const { onError, token } = options
  const link = createLink({ uri: GRAPHQL_URL, token, onError })

  client.setLink(link)

  return client
}

export default client
