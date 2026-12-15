import type { FetchResult } from '@apollo/client'
import { useMutation, useQuery } from '@apollo/client'
import { Center } from '@chakra-ui/react'
import { datadogRum } from '@datadog/browser-rum'
import type { IUser } from '@plumber/types'
import { usePostHog } from 'posthog-js/react'
import { createContext, useEffect } from 'react'

import PrimarySpinner from '@/components/PrimarySpinner'
import { LOGOUT } from '@/graphql/mutations/logout'
import { GET_CURRENT_USER } from '@/graphql/queries/get-current-user'

type CurrentUser = Pick<
  IUser,
  'id' | 'email' | 'createdAt' | 'updatedAt'
> | null

export interface AuthenticationContextParams {
  currentUser: CurrentUser
  logout: () => Promise<FetchResult<{ logout: { isSso: boolean } }>>
}

export const AuthenticationContext = createContext(
  {} as AuthenticationContextParams,
)

interface AuthenticationProviderProps {
  children: React.ReactNode
}

export const AuthenticationProvider = ({
  children,
}: AuthenticationProviderProps) => {
  const posthog = usePostHog()

  const { data, loading: fetchingCurrentUser } = useQuery<{
    getCurrentUser: CurrentUser
  }>(GET_CURRENT_USER, {
    fetchPolicy: 'no-cache',
  })

  const currentUser = data?.getCurrentUser

  const [logout] = useMutation(LOGOUT, {
    refetchQueries: [GET_CURRENT_USER],
    awaitRefetchQueries: true,
    onCompleted: () => {
      // force datadog rum to stop tracking once logged out
      datadogRum.setTrackingConsent('not-granted')
      posthog.reset()
    },
  })

  useEffect(() => {
    if (currentUser) {
      datadogRum.setUser(currentUser)
      // grant consent to start tracking once logged in
      datadogRum.setTrackingConsent('granted')
      posthog.identify(currentUser.id, { email: currentUser.email })
    }
  }, [currentUser, posthog])

  if (fetchingCurrentUser) {
    return (
      <Center height="100vh">
        <PrimarySpinner fontSize="4xl" />
      </Center>
    )
  }

  return (
    <AuthenticationContext.Provider
      value={{
        currentUser: currentUser ?? null,
        logout,
      }}
    >
      {children}
    </AuthenticationContext.Provider>
  )
}
