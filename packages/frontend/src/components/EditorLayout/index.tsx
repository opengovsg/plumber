import { ApolloError, useMutation, useQuery } from '@apollo/client'
import { Box, Flex, HStack, Icon, useDisclosure } from '@chakra-ui/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Helmet } from 'react-helmet'
import { BiChevronLeft } from 'react-icons/bi'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import Container from '@/components/Container'
import EditableInput from '@/components/EditableInput'
import Editor from '@/components/Editor'
import DemoFlowModal from '@/components/FlowRow/DemoFlowModal'
import { isStillOnPipe } from '@/components/Survey/abandon'
import { useSurvey } from '@/components/Survey/SurveyProvider'
import { NOT_FOUND } from '@/config/errors'
import { TOP_NAV_HEIGHT } from '@/config/layout'
import * as URLS from '@/config/urls'
import { EditorProvider } from '@/contexts/Editor'
import { parseEditorFlow } from '@/graphql/editor-flow'
import { UPDATE_FLOW } from '@/graphql/mutations/update-flow'
import { UPDATE_FLOW_STATUS } from '@/graphql/mutations/update-flow-status'
import { GET_FLOW } from '@/graphql/queries/get-flow'
import { parseGraphqlError } from '@/helpers/parseGraphqlError'
import { useCaptureAiBuilderFlow } from '@/hooks/useCaptureAiBuilderFlow'
import InvalidEditorPage from '@/pages/Editor/components/InvalidEditorPage'

import UnsavedChangesAlert from '../Editor/components/UnsavedChangesAlert'
import EditorSnackbar from './EditorSnackbar'
import EditorToolbar from './EditorToolbar'
import UnpublishConfirmationDialog from './UnpublishConfirmationDialog'

export default function EditorLayout() {
  const cancelRef = useRef(null)
  const resetFormRef = useRef<(() => void) | null>(null)
  const { flowId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const [updateFlow] = useMutation(UPDATE_FLOW, {
    refetchQueries: [GET_FLOW], // need to refetch flow to get the latest updatedAt
  })

  const [updateFlowStatus, { loading: isUpdatingFlowStatus }] = useMutation(
    UPDATE_FLOW_STATUS,
    {
      refetchQueries: [GET_FLOW],
    },
  )

  const [shouldWarnOnPublish, setShouldWarnOnPublish] = useState(false)
  const [shouldWarnOnLeave, setShouldWarnOnLeave] = useState(false)
  const [leaveToUrl, setLeaveToUrl] = useState(URLS.FLOWS)

  const {
    isOpen: isWarningOpen,
    onOpen: onWarningOpen,
    onClose: onWarningClose,
  } = useDisclosure()

  const {
    isOpen: isUnpublishOpen,
    onOpen: onUnpublishOpen,
    onClose: onUnpublishClose,
  } = useDisclosure()

  const unpublishCancelRef = useRef(null)

  const { data, loading, error } = useQuery(GET_FLOW, {
    skip: !flowId,
    variables: { id: flowId ?? '' },
  })

  const flow = useMemo(
    () => (data?.getFlow ? parseEditorFlow(data.getFlow) : undefined),
    [data],
  )

  const { requestSurvey, queueAbandonedSeq, clearAbandonedSeq } = useSurvey()

  const handleClose = useCallback(() => {
    searchParams.delete('showDemo')
    setSearchParams(searchParams, { replace: true })
  }, [searchParams, setSearchParams])

  const onFlowNameUpdate = useCallback(
    async (name: string) => {
      await updateFlow({
        variables: {
          input: {
            id: flowId,
            name,
            updatedAt: flow?.updatedAt,
          },
        },
      })
    },
    [flow?.updatedAt, flowId, updateFlow],
  )

  const onFlowStatusUpdate = useCallback(
    async (active: boolean) => {
      await updateFlowStatus({
        variables: {
          input: {
            id: flowId,
            active,
            updatedAt: flow?.updatedAt,
          },
        },
      })

      if (active && flowId) {
        clearAbandonedSeq(flowId)
        requestSurvey({
          isPausePoint: false,
          seqCandidate: { flow: 'pipe', type: 'completion', pipeId: flowId },
        })
      }
    },
    [
      flow?.updatedAt,
      flowId,
      updateFlowStatus,
      clearAbandonedSeq,
      requestSurvey,
    ],
  )

  const handleUnpublish = useCallback(async () => {
    await onFlowStatusUpdate(false)
  }, [onFlowStatusUpdate])

  const handleWarningClose = useCallback(() => {
    setShouldWarnOnPublish(false)
    onWarningClose()
  }, [onWarningClose])

  const handleWarnOnLeave = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
      if (shouldWarnOnLeave) {
        e.preventDefault()
        onWarningOpen()
      }
    },
    [shouldWarnOnLeave, onWarningOpen],
  )

  const onDiscardChanges = useCallback(() => {
    if (shouldWarnOnPublish) {
      onFlowStatusUpdate(!flow?.active)
      resetFormRef.current?.()
    } else {
      navigate(leaveToUrl)
    }
  }, [
    onFlowStatusUpdate,
    flow?.active,
    leaveToUrl,
    navigate,
    shouldWarnOnPublish,
  ])

  // warn user of unsaved changes when they try to close or reload the browser
  // amd when they try to use the browser back
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!shouldWarnOnLeave) {
        return
      }

      e.preventDefault()
      e.returnValue = '' // legacy but still required by some browsers
    }

    // Push a barrier entry for back button interception
    if (shouldWarnOnLeave) {
      window.history.pushState(null, '', window.location.href)
    }

    const handlePopState = () => {
      if (!shouldWarnOnLeave) {
        return
      }

      window.history.pushState(null, '', window.location.href)
      onWarningOpen()
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    window.addEventListener('popstate', handlePopState)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      window.removeEventListener('popstate', handlePopState)
    }
  }, [shouldWarnOnLeave, onWarningOpen])

  useCaptureAiBuilderFlow(flow)

  // Leaving an unpublished pipe counts as an abandon. beforeunload is
  // unreliable, so only in-app navigation away from the pipe is detected.
  const isAbandonableRef = useRef(false)
  useEffect(() => {
    isAbandonableRef.current = !!flow && !flow.active && flow.role !== 'viewer'
  })
  useEffect(() => {
    if (!flowId) {
      return
    }

    // Coming back to the pipe means the user did not leave it.
    clearAbandonedSeq(flowId)

    return () => {
      // The route has already changed when this cleanup runs.
      if (
        isAbandonableRef.current &&
        !isStillOnPipe(window.location.pathname, flowId)
      ) {
        queueAbandonedSeq({ flow: 'regular', refId: flowId })
      }
    }
  }, [flowId, clearAbandonedSeq, queueAbandonedSeq])

  // navigate user to not found page if flow does not belong to the user
  if (
    error instanceof ApolloError &&
    parseGraphqlError(error).code === NOT_FOUND
  ) {
    return <InvalidEditorPage />
  }

  if (!flowId || !flow) {
    return null
  }

  // for loading demo video
  const showDemo = searchParams.get('showDemo')
  const demoVideoDetails = flow.template?.demoVideoDetails
  const shouldOpenDemoModal = showDemo === 'true' && !!demoVideoDetails

  return (
    <EditorProvider
      flow={flow}
      shouldWarnOnLeave={shouldWarnOnLeave}
      setShouldWarnOnLeave={setShouldWarnOnLeave}
      resetFormRef={resetFormRef}
    >
      <Helmet>
        <title>{flow?.name} | Pipe</title>
      </Helmet>
      <Flex h="100vh" flexDirection="column">
        <HStack
          position="fixed"
          top={0}
          left={0}
          right={0}
          zIndex={10}
          bg="white"
          justifyContent="space-between"
          alignItems="center"
          h={TOP_NAV_HEIGHT}
          px={{ base: 4, md: 8 }}
          borderBottom="1px solid"
          borderColor="base.divider.medium"
        >
          <Flex flex={1} alignItems="center" minWidth={0}>
            <Box
              as={Link}
              to={URLS.FLOWS}
              mt={1}
              ml="-7px"
              mr={2}
              flexShrink={0}
              onClick={handleWarnOnLeave}
            >
              <Icon
                boxSize={6}
                color="base.content.default"
                as={BiChevronLeft}
              />
            </Box>

            <Flex flex={1} minWidth={0}>
              <EditableInput
                value={flow?.name}
                fontWeight={500}
                onSave={onFlowNameUpdate}
                readOnly={loading || flow?.role === 'viewer'}
              />
            </Flex>
          </Flex>
          <EditorToolbar
            loading={loading}
            shouldWarnOnLeave={shouldWarnOnLeave}
            setShouldWarnOnPublish={setShouldWarnOnPublish}
            onFlowStatusUpdate={onFlowStatusUpdate}
            onUnpublish={onUnpublishOpen}
            setLeaveToUrl={setLeaveToUrl}
            handleWarnOnLeave={handleWarnOnLeave}
          />
        </HStack>

        <Container
          maxW="full"
          p={0}
          mt={TOP_NAV_HEIGHT}
          flex={1}
          overflowY="auto"
        >
          <Editor />
        </Container>
      </Flex>

      <EditorSnackbar
        isOpen={!!flow?.active}
        handleUnpublish={onUnpublishOpen}
      />

      {shouldOpenDemoModal && (
        <DemoFlowModal
          onClose={handleClose}
          demoVideoDetails={demoVideoDetails}
        />
      )}

      <UnsavedChangesAlert
        cancelRef={cancelRef}
        isOpen={isWarningOpen}
        onClose={handleWarningClose}
        onLeave={onDiscardChanges}
        requiresCompleteStep={shouldWarnOnPublish}
      />

      <UnpublishConfirmationDialog
        cancelRef={unpublishCancelRef}
        flowName={flow.name}
        isOpen={isUnpublishOpen}
        isLoading={isUpdatingFlowStatus}
        onClose={onUnpublishClose}
        onUnpublish={handleUnpublish}
        steps={flow.steps}
      />
    </EditorProvider>
  )
}
