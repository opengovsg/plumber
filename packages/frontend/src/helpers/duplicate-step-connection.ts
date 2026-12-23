import type { IStep } from '@plumber/types'

/**
 * Legacy steps can keep another app's connection after switching apps. For
 * apps with auth the backend rejects that copy, so the copy leaves the
 * connection for the user to choose.
 */
export function getConnectionToCopy(
  step: Pick<IStep, 'appKey' | 'connection'>,
): { id: string } | undefined {
  const { connection } = step

  if (!connection?.id) {
    return undefined
  }

  if (connection.key && connection.key !== step.appKey) {
    return undefined
  }

  return { id: connection.id }
}
