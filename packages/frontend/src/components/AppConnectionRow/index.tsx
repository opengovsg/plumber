import {
  ServerError,
  useApolloClient,
  useLazyQuery,
  useMutation,
} from '@apollo/client'
import {
  Box,
  Card,
  Flex,
  HStack,
  Spinner,
  Stack,
  StackDivider,
  Text,
  useDisclosure,
} from '@chakra-ui/react'
import { useToast } from '@opengovsg/design-system-react'
import type { IConnection } from '@plumber/types'
import { DateTime } from 'luxon'
import * as React from 'react'
import { useCallback, useRef, useState } from 'react'
import { MdCheckCircle, MdError } from 'react-icons/md'
import { useNavigate } from 'react-router-dom'

import ConnectionContextMenu from '@/components/AppConnectionContextMenu'
import type { AlertDialogType } from '@/components/MenuAlertDialog'
import MenuAlertDialog from '@/components/MenuAlertDialog'
import * as URLS from '@/config/urls'
import { DELETE_CONNECTION } from '@/graphql/mutations/delete-connection'
import { GET_APP_CONNECTIONS } from '@/graphql/queries/get-app-connections'
import { TEST_CONNECTION } from '@/graphql/queries/test-connection'
import { parseGraphqlError } from '@/helpers/parseGraphqlError'
import { useSessionExpiredToast } from '@/hooks/useSessionExpiredToast'

interface AppConnectionRowProps {
  connection: IConnection
  supportsConnectionEdit?: boolean
}

const AppConnectionRow = (props: AppConnectionRowProps): React.ReactElement => {
  const toast = useToast()
  const showSessionExpiredToast = useSessionExpiredToast()
  const navigate = useNavigate()
  const client = useApolloClient()

  const [verificationVisible, setVerificationVisible] = useState(false)
  const [isVerified, setIsVerified] = useState(false)

  const [testConnection, { called: testCalled, loading: testLoading }] =
    useLazyQuery(TEST_CONNECTION, {
      fetchPolicy: 'network-only',
      onCompleted: () => {
        setTimeout(() => setVerificationVisible(false), 3000)
      },
      onError: () => {
        setTimeout(() => setVerificationVisible(false), 3000)
      },
    })

  const [deleteConnection, { loading: isDeletingConnection }] =
    useMutation(DELETE_CONNECTION)

  const {
    id,
    key,
    formattedData,
    createdAt,
    updatedAt,
    flowCount,
    hasPublishedFlows,
  } = props.connection

  const cancelRef = useRef<HTMLButtonElement>(null)

  const {
    isOpen: isDialogOpen,
    onOpen: onDialogOpen,
    onClose: onDialogClose,
  } = useDisclosure()

  const [dialogType, setDialogType] = useState<AlertDialogType>('delete')

  const onConnectionDelete = useCallback(async () => {
    await deleteConnection({
      variables: { input: { id } },
      // onError owns the error toast, so skip the global one.
      context: { autoSnackbar: false },
      update: (cache) => {
        const connectionCacheId = cache.identify({
          __typename: 'Connection',
          id,
        })

        cache.evict({
          id: connectionCacheId,
        })
      },
      onCompleted: () => {
        onDialogClose()
        toast({
          title: 'The connection has been deleted.',
          status: 'success',
          duration: 3000,
          isClosable: true,
          position: 'bottom-right',
        })
      },
      onError: (error) => {
        onDialogClose()

        // autoSnackbar: false also skips the shared 401 handler, so show the
        // session-expired toast here to keep its sign-in action.
        if ((error.networkError as ServerError | null)?.statusCode === 401) {
          showSessionExpiredToast()

          return
        }

        toast({
          title: 'Unable to delete connection',
          description: parseGraphqlError(error).message,
          status: 'error',
          duration: 8000,
          isClosable: true,
          position: 'bottom-right',
        })
      },
    })
  }, [deleteConnection, id, toast, showSessionExpiredToast, onDialogClose])

  // The list has no polling, so published state can go stale while the page
  // stays open. Refetch in the background so Delete recovers after an unpublish.
  const onMenuOpen = useCallback(() => {
    client.refetchQueries({ include: [GET_APP_CONNECTIONS] }).catch(() => {
      // Keep the last known state. The next open retries.
    })
  }, [client])

  const onConfirmEdit = useCallback(() => {
    onDialogClose()
    navigate(URLS.APP_EDIT_CONNECTION(key, id))
  }, [id, key, navigate, onDialogClose])

  const onContextMenuAction = useCallback(
    async (
      _event: React.MouseEvent<Element, MouseEvent>,
      action: { type: string },
    ) => {
      if (action.type === 'delete') {
        setDialogType('delete')
        onDialogOpen()
      } else if (action.type === 'edit') {
        setDialogType('edit-connection')
        onDialogOpen()
      } else if (action.type === 'test') {
        setVerificationVisible(true)

        const testResults = await testConnection({
          variables: { connectionId: id },
        })

        if (
          testResults.data?.testConnection?.connectionVerified === false ||
          testResults.data?.testConnection?.registrationVerified === false
        ) {
          setIsVerified(false)
        } else {
          setIsVerified(true)
        }
      }
    },
    [id, onDialogOpen, testConnection],
  )

  const relativeCreatedAt = DateTime.fromMillis(
    Number.parseInt(createdAt, 10),
  ).toRelative()

  const relativeUpdatedAt = DateTime.fromMillis(
    Number.parseInt(updatedAt, 10),
  ).toRelative()

  return (
    <>
      <Card
        boxShadow="none"
        display="flex"
        flexDir="row"
        p={4}
        alignItems="center"
        justifyContent="space-between"
        borderRadius="0"
        borderBottom="1px solid"
        borderBottomColor="base.divider.medium"
      >
        <Stack
          justifyContent="center"
          alignItems="flex-start"
          flex={1}
          minW={0}
          spacing={1}
        >
          <Text
            textStyle={['body-2', 'body-1', 'subhead-1']}
            textAlign="left"
            noOfLines={1}
          >
            {formattedData?.screenName?.toString() || 'Unnamed'}
          </Text>

          <HStack
            spacing={2}
            divider={<StackDivider borderColor="base.divider.strong" />}
          >
            <Text textStyle="caption-2" whiteSpace="nowrap">
              Added {relativeCreatedAt}
            </Text>
            <Text textStyle="caption-2" whiteSpace="nowrap">
              Last updated {relativeUpdatedAt}
            </Text>
          </HStack>
        </Stack>

        <Flex gap={[0, 1, 2]} alignItems="center" flexShrink={0}>
          <Flex gap={2}>
            {verificationVisible && testCalled && testLoading && (
              <>
                <Spinner size="sm" />
                <Text textStyle="caption-2">Testing...</Text>
              </>
            )}
            {verificationVisible &&
              testCalled &&
              !testLoading &&
              isVerified && (
                <>
                  <MdCheckCircle size={16} color="green" />
                  <Text textStyle="caption-2">Test successful</Text>
                </>
              )}
            {verificationVisible &&
              testCalled &&
              !testLoading &&
              !isVerified && (
                <>
                  <MdError size={16} color="red" />
                  <Text textStyle="caption-2">Test failed</Text>
                </>
              )}
          </Flex>

          <Box px={4} flexShrink={0}>
            <Text
              textStyle="caption-1"
              display={{ base: 'none', md: 'inline-block' }}
              textAlign="center"
            >
              <Text fontSize={16}>{flowCount}</Text>
              pipes
            </Text>
          </Box>

          <Box>
            <ConnectionContextMenu
              appKey={key}
              connectionId={id}
              supportsConnectionEdit={props.supportsConnectionEdit}
              hasPublishedFlows={hasPublishedFlows}
              onMenuOpen={onMenuOpen}
              onMenuItemClick={onContextMenuAction}
            />
          </Box>
        </Flex>
      </Card>

      <MenuAlertDialog
        isDialogOpen={isDialogOpen}
        cancelRef={cancelRef}
        onDialogClose={onDialogClose}
        dialogHeader="Connection"
        dialogType={dialogType}
        onClick={dialogType === 'delete' ? onConnectionDelete : onConfirmEdit}
        isLoading={dialogType === 'delete' ? isDeletingConnection : false}
      />
    </>
  )
}

export default AppConnectionRow
