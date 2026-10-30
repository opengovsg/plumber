import { ApolloError, useQuery } from '@apollo/client'
import { Center, Flex } from '@chakra-ui/react'
import type { ITableMetadata } from '@plumber/types'
import { useEffect, useRef } from 'react'
import { Helmet } from 'react-helmet'
import { useParams } from 'react-router-dom'

import PrimarySpinner from '@/components/PrimarySpinner'
import {
  INVALID_TILE_VIEW_KEY,
  INVALID_TILE_VIEW_TOKEN,
  NOT_FOUND,
} from '@/config/errors'
import * as URLS from '@/config/urls'
import { TILE_MIGRATING_EVENT } from '@/graphql/link'
import { GET_TABLE } from '@/graphql/queries/tiles/get-table'
import { parseGraphqlError } from '@/helpers/parseGraphqlError'

import { MissingTile } from '../UnauthorizedTile'
import Table from './components/Table'
import TableBanner from './components/TableBanner'
import TilePasswordPrompt from './components/TilePasswordPrompt'
import { TableContextProvider } from './contexts/TableContext'
import { useFetchAllRows } from './hooks/useFetchAllRows'
import { useViewToken } from './hooks/useViewToken'

export default function Tile(): JSX.Element | null {
  const { tileId: tableId, viewOnlyKey: urlViewOnlyKey } = useParams<{
    tileId: string
    viewOnlyKey?: string
  }>()

  const { viewToken, storeViewToken } = useViewToken(tableId as string)

  const viewOnlyHeaders = urlViewOnlyKey
    ? {
        'x-tiles-view-key': urlViewOnlyKey,
        ...(viewToken && { 'x-tiles-view-token': viewToken }),
      }
    : undefined

  const { rows, isFetching, isThroughputError, refetch } = useFetchAllRows({
    tableId: tableId as string,
    urlViewOnlyKey,
    viewToken,
  })

  const {
    data: getTableData,
    loading: isTableLoading,
    error: getTableError,
    called: isGetTableCalled,
    refetch: refetchTable,
    startPolling,
    stopPolling,
  } = useQuery<{
    getTable: ITableMetadata
  }>(GET_TABLE, {
    variables: {
      tableId,
    },
    context: viewOnlyHeaders
      ? {
          headers: viewOnlyHeaders,
        }
      : undefined,
  })

  const ownRole = getTableData?.getTable?.role
  const loadedTableId = getTableData?.getTable?.id
  const isMigrating = getTableData?.getTable?.isMigrating ?? false
  const refetchRowsRef = useRef(refetch)
  refetchRowsRef.current = refetch

  // Column reorder refetches GET_TABLE. Depending on that result would reload
  // rows and visually duplicate them.
  useEffect(() => {
    if (loadedTableId) {
      void refetchRowsRef.current()
    }
  }, [loadedTableId, viewToken, urlViewOnlyKey])

  // Polling only while frozen lets the editor unlock without a reload.
  useEffect(() => {
    if (isMigrating) {
      startPolling(15_000)
    } else {
      stopPolling()
    }
  }, [isMigrating, startPolling, stopPolling])

  // A mutation can hit a freeze that started after GET_TABLE loaded.
  // The rows refetch recovers from a DynamoDB cursor rejected after the flip.
  useEffect(() => {
    const onTileMigrating = () => {
      void refetchTable()
      void refetchRowsRef.current()
    }
    window.addEventListener(TILE_MIGRATING_EVENT, onTileMigrating)
    return () =>
      window.removeEventListener(TILE_MIGRATING_EVENT, onTileMigrating)
  }, [refetchTable])

  // Refetch table data when view token changes (e.g. after password verification)
  useEffect(() => {
    if (viewToken && getTableError) {
      refetchTable()
    }
  }, [viewToken, getTableError, refetchTable])

  // On first load, show loading spinner
  if (isTableLoading && !isGetTableCalled) {
    return (
      <Center height="100vh">
        <PrimarySpinner fontSize="6xl" thickness="4px" margin="auto" />
      </Center>
    )
  }

  if (getTableError) {
    if (getTableError instanceof ApolloError) {
      // Check for password-protected tile error<
      const { code, data } = parseGraphqlError(getTableError)

      if (
        code === INVALID_TILE_VIEW_TOKEN &&
        urlViewOnlyKey &&
        data?.tableName
      ) {
        return (
          <TilePasswordPrompt
            tableId={tableId as string}
            tableName={data?.tableName as string}
            viewOnlyKey={urlViewOnlyKey}
            onSuccess={storeViewToken}
          />
        )
      }

      if (code === NOT_FOUND) {
        return (
          <MissingTile title="You do not have access to this Tile, or it does not exist." />
        )
      }

      if (code === INVALID_TILE_VIEW_KEY) {
        window.location.href = URLS.UNAUTHORIZED_TILE

        return null
      }
    }

    return (
      <MissingTile title="Error loading your tile. Please refresh and try again." />
    )
  }

  if (!getTableData?.getTable) {
    return null
  }

  const {
    id,
    name,
    columns,
    viewOnlyKey,
    isPasswordProtected,
    collaborators,
    databaseType,
  } = getTableData.getTable

  return (
    <TableContextProvider
      tableName={name}
      tableId={id}
      databaseType={databaseType}
      tableColumns={columns}
      tableRows={rows}
      viewOnlyKey={viewOnlyKey}
      isPasswordProtected={isPasswordProtected}
      collaborators={collaborators}
      role={ownRole}
      isMigrating={isMigrating}
      isFetching={isFetching}
      isThroughputError={isThroughputError}
      refetch={refetch}
    >
      <Helmet>
        <meta name="robots" content="noindex,nofollow" />
        <title>{name} | Tile</title>
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"
        />
      </Helmet>
      {/* The table fills the space under the banner, which can appear while the page is open. */}
      <Flex
        flexDir="column"
        alignItems="stretch"
        h="100vh"
        sx={{ '@supports (height: 100dvh)': { h: '100dvh' } }}
      >
        <TableBanner />
        <Table />
      </Flex>
    </TableContextProvider>
  )
}
