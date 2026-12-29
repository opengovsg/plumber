import { useMutation, useQuery } from '@apollo/client'
import {
  Alert,
  AlertIcon,
  Box,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  Text,
  VStack,
} from '@chakra-ui/react'
import { Button, Infobox, Link } from '@opengovsg/design-system-react'
import type { IApp, IField, IJSONObject } from '@plumber/types'
import { usePostHog } from 'posthog-js/react'
import * as React from 'react'
import type { FieldValues, SubmitHandler } from 'react-hook-form'

import ConnectionHeader from '@/components/FlowStepConfigurationModal/ChooseAndAddConnection/ConnectionHeader'
import { DEFAULT_ADD_CONNECTION_LABEL } from '@/components/FlowStepConfigurationModal/constants'
import InputCreator from '@/components/InputCreator'
import { REPLACE_CONNECTION_CREDENTIALS } from '@/graphql/mutations/replace-connection-credentials'
import { GET_APP_CONNECTIONS } from '@/graphql/queries/get-app-connections'
import { processStep } from '@/helpers/authenticationSteps'
import computeAuthStepVariables from '@/helpers/computeAuthStepVariables'
import { getOpenerOrigin } from '@/helpers/window'

import Form from '../Form'

interface AddAppConnectionProps {
  onClose: (response: Record<string, unknown>) => void
  application: IApp
  connectionId?: string
  flowId?: string
}

interface Response {
  [key: string]: unknown
}

const LABEL_FIELD_KEYS = new Set(['screenName', 'label'])

const withLabelPrefill = (field: IField, labelDefault: string): IField => {
  if (!LABEL_FIELD_KEYS.has(field.key) || !labelDefault) {
    return field
  }

  if (field.type === 'string' || field.type === 'multiline') {
    return { ...field, value: labelDefault }
  }

  return field
}

/**
 * TODO: deprecate this component, we only need to support the callback route
 * /app/:appKey/connections/add
 */
export default function AddAppConnection(
  props: AddAppConnectionProps,
): React.ReactElement {
  const posthog = usePostHog()
  const { application, connectionId, onClose, flowId } = props
  const { name, authDocUrl, key, auth } = application
  const [error, setError] = React.useState<IJSONObject | null>(null)
  const [inProgress, setInProgress] = React.useState(false)

  const [replaceConnectionCredentials] = useMutation(
    REPLACE_CONNECTION_CREDENTIALS,
  )

  const hasConnection = Boolean(connectionId)
  const steps = auth?.authenticationSteps

  const { data: connectionsData, loading: connectionLoading } = useQuery(
    GET_APP_CONNECTIONS,
    {
      variables: { key },
      skip: !connectionId,
    },
  )

  const editingConnection = connectionsData?.getApp?.connections?.find(
    (connection: {
      id?: string
      editableLabel?: string | null
      environment?: { label: string } | null
    }) => connection.id === connectionId,
  )

  const labelDefault = editingConnection?.editableLabel ?? ''
  const envLabel = editingConnection?.environment?.label

  const defaultValues = React.useMemo(() => {
    if (!hasConnection || !labelDefault) {
      return
    }

    return {
      screenName: labelDefault,
      label: labelDefault,
    }
  }, [hasConnection, labelDefault])

  React.useEffect(() => {
    if (
      // checks if this window/popup is opened by the same origin
      getOpenerOrigin() === window.location.origin
    ) {
      window.opener.postMessage(
        {
          source: 'plumber',
          payload: window.location.search,
        },
        // ensures that the message is only sent to the origin that opened the popup
        window.location.origin,
      )
    }
  }, [])

  const submitHandler: SubmitHandler<FieldValues> = React.useCallback(
    async (data) => {
      if (hasConnection && connectionId) {
        setInProgress(true)
        setError(null)

        try {
          const result = await replaceConnectionCredentials({
            variables: {
              input: {
                id: connectionId,
                formattedData: data,
              },
            },
            context: {
              autoSnackbar: false,
            },
          })

          onClose({
            replaceConnectionCredentials:
              result.data?.replaceConnectionCredentials,
          })
        } catch (error_) {
          const mutationError = error_ as IJSONObject
          setError((mutationError.graphQLErrors as IJSONObject[])?.[0])
        } finally {
          setInProgress(false)
        }

        return
      }

      if (!steps) {
        return
      }

      setInProgress(true)
      setError(null)

      const response: Response = {
        key,
        connection: {
          id: connectionId,
        },
        fields: data,
        flowId,
      }

      let stepIndex = 0

      while (stepIndex < steps.length) {
        const step = steps[stepIndex]
        const variables = computeAuthStepVariables(step.arguments, response)

        try {
          const stepResponse = await processStep(step, variables)

          response[step.name] = stepResponse
        } catch (error_) {
          const error = error_ as IJSONObject
          setError((error.graphQLErrors as IJSONObject[])?.[0])
          setInProgress(false)

          break
        }

        stepIndex++

        if (stepIndex === steps.length) {
          posthog.capture('app_connection_connected', { app_key: key })
          onClose(response)
        }
      }

      setInProgress(false)
    },
    [
      connectionId,
      flowId,
      hasConnection,
      key,
      onClose,
      posthog,
      replaceConnectionCredentials,
      steps,
    ],
  )

  if (auth?.connectionType !== 'user-added') {
    return (
      <Modal isOpen={true} onClose={() => onClose({})}>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Error</ModalHeader>
          <ModalCloseButton />
          <ModalBody pb={8}>
            <Infobox variant="error">
              Editing this connection is not supported
            </Infobox>
          </ModalBody>
        </ModalContent>
      </Modal>
    )
  }

  return (
    <Modal
      isOpen={true}
      onClose={() => onClose({})}
      data-test="add-app-connection-dialog"
    >
      <ModalOverlay />
      <ModalContent overflow="hidden">
        <Box my={8}>
          <ConnectionHeader
            selectedApp={application}
            headerText={
              hasConnection
                ? `Edit ${name} connection`
                : (auth?.connectionModalLabel?.addConnectionLabel ??
                  DEFAULT_ADD_CONNECTION_LABEL)
            }
          />
          <ModalCloseButton mt={2} size="xs" colorScheme="secondary" />
        </Box>

        {authDocUrl && (
          <Alert status="info" fontWeight="300" px={8}>
            <AlertIcon />
            Visit our
            <Link isExternal href={authDocUrl} target="_blank" mx={1}>
              guide
            </Link>
            to learn more about how to connect {name}.
          </Alert>
        )}

        {error && (
          <Alert
            status="error"
            mt={1}
            fontWeight="500"
            wordBreak="break-all"
            px={8}
          >
            <AlertIcon />
            <>
              {error.message}
              {error.details && (
                <pre style={{ whiteSpace: 'pre-wrap' }}>
                  {JSON.stringify(error.details, null, 2)}
                </pre>
              )}
            </>
          </Alert>
        )}

        <ModalBody>
          {hasConnection && connectionLoading ? null : (
            <Form defaultValues={defaultValues} onSubmit={submitHandler}>
              <VStack gap={4} pt={4} pb={8} alignItems="stretch">
                {hasConnection && key === 'telegram-bot' ? (
                  <Infobox>
                    The connection name is taken from the bot after you save.
                  </Infobox>
                ) : null}

                {hasConnection && envLabel ? (
                  <Text textStyle="body-2" color="base.content.medium">
                    Environment: {envLabel}
                  </Text>
                ) : null}

                {auth?.fields?.map((field: IField) => (
                  <InputCreator
                    key={field.key}
                    schema={withLabelPrefill(field, labelDefault)}
                  />
                ))}

                <Button
                  type="submit"
                  variant="solid"
                  colorScheme="primary"
                  isLoading={inProgress}
                  data-test="create-connection-button"
                  isFullWidth
                >
                  {hasConnection ? 'Update connection' : 'Connect'}
                </Button>
              </VStack>
            </Form>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  )
}
