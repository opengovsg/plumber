import logger from './logger'

interface RejectionDetails {
  errorName?: string
  errorMessage: string
  stack?: string
}

const UNREADABLE_REASON: RejectionDetails = {
  errorMessage: 'Rejection reason could not be read',
}

const describeReason = (reason: unknown): RejectionDetails => {
  if (reason instanceof Error) {
    return {
      errorName: reason.name,
      errorMessage: reason.message,
      stack: reason.stack,
    }
  }

  // String() cannot throw on a primitive, but can on an object.
  if (
    reason === null ||
    (typeof reason !== 'object' && typeof reason !== 'function')
  ) {
    return { errorMessage: String(reason) }
  }

  return { errorMessage: `Non-Error rejection of type ${typeof reason}` }
}

/**
 * IMPORTANT: Registering this as the `unhandledRejection` listener stops Node
 * from exiting, so one failed request cannot take down the whole server.
 * This listener must not throw. A throw here becomes an uncaught exception,
 * which exits the process.
 */
export const logUnhandledRejection = (reason: unknown): void => {
  let details: RejectionDetails

  try {
    details = describeReason(reason)
  } catch {
    // An Error subclass can define throwing getters for name, message or stack.
    details = UNREADABLE_REASON
  }

  logger.error('Server unhandled rejection', {
    event: 'server-unhandled-rejection',
    ...details,
  })
}
