import { useQuery } from '@apollo/client'
import { Box, Center, Flex, useDisclosure } from '@chakra-ui/react'
import { Pagination } from '@opengovsg/design-system-react'
import type { IFlow } from '@plumber/types'
import type { ReactElement } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import AnnouncementModal from '@/components/AnnouncementModal'
import { useAnnouncementModal } from '@/components/AnnouncementModal/useAnnouncementModal'
import Container from '@/components/Container'
import DebouncedSearchInput from '@/components/DebouncedSearchInput'
import FlowRow from '@/components/FlowRow'
import PageTitle from '@/components/PageTitle'
import PrimarySpinner from '@/components/PrimarySpinner'
import SearchEmptyState from '@/components/SearchEmptyState'
import { useSurvey } from '@/components/Survey/SurveyProvider'
import * as URLS from '@/config/urls'
import { GET_FLOWS } from '@/graphql/queries/get-flows'
import { usePaginationAndFilter } from '@/hooks/usePaginationAndFilter'

import ApproveTransfersInfobox from './components/ApproveTransfersInfobox'
import CreateFlowModal from './components/CreateFlowModal'
import CreatePipeButton from './components/CreatePipeButton'
import EmptyFlows from './components/EmptyFlows'
import type { FLOW_CREATE_MODE } from './contexts/CreateFlowContext'
import { CreateFlowContextProvider } from './contexts/CreateFlowContext'

const FLOWS_PER_PAGE = 10
const FLOWS_TITLE = 'Pipes'

interface FlowsInternalProps {
  isLoading: boolean
  isSearching: boolean
  flows: IFlow[]
  onCreateModalOpen: () => void
}

const getLimitAndOffset = (page: number) => ({
  limit: FLOWS_PER_PAGE,
  offset: (page - 1) * FLOWS_PER_PAGE,
})

const FlowsList = ({ isLoading, isSearching, flows }: FlowsInternalProps) => {
  const hasFlows = flows.length > 0
  const hasNoUserFlows = !hasFlows && !isSearching
  const isEmptySearchResults = !hasFlows && isSearching

  if (isLoading) {
    return (
      <Center mt={8}>
        <PrimarySpinner fontSize="4xl" />
      </Center>
    )
  }

  if (hasNoUserFlows) {
    return <EmptyFlows />
  }

  if (isEmptySearchResults) {
    return (
      <SearchEmptyState
        title="No pipes found"
        subtitle="Try different keywords or check for typos."
      />
    )
  }

  return (
    <Box>
      {flows.map((flow) => (
        <FlowRow key={flow.id} flow={flow} />
      ))}
    </Box>
  )
}

export default function Flows(): ReactElement {
  const { input, page, setSearchParams, isSearching } = usePaginationAndFilter()
  const { isOpen, onOpen, onClose } = useDisclosure()
  const [createMode, setCreateMode] = useState<FLOW_CREATE_MODE | null>(null)
  const navigate = useNavigate()

  const { hasSeenLatestAnnouncement, dismiss: dismissAnnouncement } =
    useAnnouncementModal()

  const shouldShowAnnouncement = !hasSeenLatestAnnouncement

  const handleTryAiBuilder = useCallback(() => {
    dismissAnnouncement()
    navigate(`${URLS.EDITOR}/ai`)
  }, [dismissAnnouncement, navigate])

  const { data, loading } = useQuery(GET_FLOWS, {
    variables: {
      ...getLimitAndOffset(page),
      name: input,
    },
  })

  const { pageInfo, edges } = data?.getFlows || {}
  const flows: IFlow[] = edges?.map(({ node }: { node: IFlow }) => node) ?? []
  const totalCount: number = pageInfo?.totalCount ?? 0
  const hasPagination = !loading && totalCount > FLOWS_PER_PAGE
  const hasNoUserFlows = flows.length === 0 && !isSearching

  // The dashboard is the natural pause point for CSAT and queued abandon SEQ.
  const { requestSurvey, releaseDashboardSurvey } = useSurvey()
  useEffect(() => {
    requestSurvey({ isPausePoint: true })
  }, [requestSurvey])
  useEffect(() => releaseDashboardSurvey, [releaseDashboardSurvey])

  // ensure invalid pages won't be accessed even after deleting flows
  const lastPage = Math.ceil(totalCount / FLOWS_PER_PAGE)
  useEffect(() => {
    // Defer the search params update till after the initial render
    if (lastPage !== 0 && page > lastPage) {
      setSearchParams({ page: lastPage })
    }
  }, [lastPage, page, setSearchParams])

  return (
    <CreateFlowContextProvider
      createMode={createMode}
      setCreateMode={setCreateMode}
    >
      <Container py={9}>
        {!hasNoUserFlows && (
          <PageTitle
            title={FLOWS_TITLE}
            searchComponent={
              <DebouncedSearchInput
                searchValue={input}
                onChange={(input) => setSearchParams({ input })}
              />
            }
            createComponent={<CreatePipeButton onOpen={onOpen} />}
          />
        )}

        <ApproveTransfersInfobox />

        <FlowsList
          flows={flows}
          isLoading={loading}
          isSearching={isSearching}
          onCreateModalOpen={onOpen}
        />

        {hasPagination && (
          <Flex justifyContent="center" mt={6}>
            <Pagination
              currentPage={pageInfo?.currentPage}
              onPageChange={(page) => setSearchParams({ page })}
              pageSize={FLOWS_PER_PAGE}
              totalCount={totalCount}
            />
          </Flex>
        )}
        {isOpen && (
          <CreateFlowModal
            onClose={() => {
              onClose()
              setCreateMode(null)
            }}
          />
        )}

        {shouldShowAnnouncement && (
          <AnnouncementModal
            isOpen
            onClose={dismissAnnouncement}
            onPrimaryAction={handleTryAiBuilder}
          />
        )}
      </Container>
    </CreateFlowContextProvider>
  )
}
