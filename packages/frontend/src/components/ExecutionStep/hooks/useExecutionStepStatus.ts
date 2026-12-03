import { useQuery } from '@apollo/client'
import type { IApp, IExecution, IJSONObject } from '@plumber/types'
import { useMemo } from 'react'

import { GroupStatusType } from '@/components/ExecutionGroup/GroupStatusFilter'
import { GET_APP } from '@/graphql/queries/get-app'

import {
  delayPausedIcon,
  failureIcon,
  partialIcon,
  successIcon,
  waitingIcon,
} from '../components/StatusIcons'

// This is frontend hardcoded, remember to change if error name changes
const ERROR_NAME_DELAY_PAUSED = 'Delay until timestamp entered is in the past'

export interface UseExecutionStepStatusProps {
  appKey: string
  status?: string
  errorDetails?: IJSONObject | null
  execution?: IExecution
  jobId?: string
}

export interface UseExecutionStepStatusReturn {
  app: IApp | null
  appName: string
  statusIcon: React.ReactElement
  isStepSuccessful: boolean
  hasError: boolean
  isPartialSuccess: boolean
  isDelayPaused: boolean
  canRetry: boolean
  loading: boolean
  customRetryButtonText?: string
}

export const useExecutionStepStatus = ({
  appKey,
  status,
  errorDetails,
  execution,
  jobId,
}: UseExecutionStepStatusProps): UseExecutionStepStatusReturn => {
  const { data, loading } = useQuery(GET_APP, {
    variables: { key: appKey },
  })

  const app: IApp = data?.getApp
  const appName = app?.name ?? appKey
  const hasError = !!errorDetails
  const isStepSuccessful = status === 'success'
  const hasExecutionFailed = execution?.status === 'failure'
  const isPartialSuccess = status === 'success' && hasError
  const isDelayPaused = errorDetails?.name === ERROR_NAME_DELAY_PAUSED

  const canRetry =
    !isStepSuccessful &&
    !!jobId &&
    hasExecutionFailed &&
    execution?.flow?.role !== 'viewer'

  const statusIcon = useMemo(() => {
    if (isDelayPaused) {
      return delayPausedIcon
    }

    if (isPartialSuccess) {
      return partialIcon
    }

    if (isStepSuccessful) {
      return successIcon
    }

    if (status === GroupStatusType.Waiting) {
      return waitingIcon
    }

    return failureIcon
  }, [isPartialSuccess, isStepSuccessful, status, isDelayPaused])

  const customRetryButtonText = useMemo(() => {
    // specific to email by postman where we want to allow users to retry without attachments
    // postman returns this error code when:
    // - attachment is password-protected; AND/OR
    // - attachment is unsupported
    if (
      errorDetails?.name === 'Unsupported attachment file type' ||
      errorDetails?.name === 'Password-protected attachment(s)'
    ) {
      return 'Retry without attachments'
    }

    return
  }, [errorDetails])

  return {
    app,
    appName,
    statusIcon,
    isStepSuccessful,
    hasError,
    isPartialSuccess,
    isDelayPaused,
    canRetry,
    loading,
    customRetryButtonText,
  }
}
