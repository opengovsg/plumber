import logger from './logger'

interface RunBoundedExportParams {
  // Prefix of the logged events, such as analytics.mutation_log.
  event: string
  run: (signal: AbortSignal) => Promise<void>
  deadlineMs: number
  stop: AbortSignal
}

// An abort event never fires on a signal that is already aborted, so that case rejects at once.
function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    })
  })
}

/**
 * Runs an export that archival waits for under a deadline, so archival starts on time.
 *
 * IMPORTANT: the race also stops the wait on a database or S3 call that ignores the signal.
 */
export async function runBoundedExport({
  event,
  run,
  deadlineMs,
  stop,
}: RunBoundedExportParams): Promise<boolean> {
  const startedAt = Date.now()
  const deadline = AbortSignal.timeout(deadlineMs)
  const signal = AbortSignal.any([stop, deadline])
  try {
    // A SIGTERM during an earlier export aborts stop before this one starts. Never start the export then.
    signal.throwIfAborted()
    await Promise.race([run(signal), rejectOnAbort(signal)])
    logger.info({
      event: `${event}.complete`,
      durationMs: Date.now() - startedAt,
      deadlineMs,
    })
    return true
  } catch (err) {
    logger.error({
      event: `${event}.error`,
      durationMs: Date.now() - startedAt,
      deadlineMs,
      timedOut: deadline.aborted,
      err,
    })
    return false
  }
}
