import type { IActionJobData } from '@plumber/types'
import type { JobPro, ProcessorPro, WorkerPro } from '@taskforcesh/bullmq-pro'
import type { Mock } from 'vitest'

type WorkerProClass = typeof WorkerPro

type WorkerProProcessor = ConstructorParameters<WorkerProClass>[1]

// WorkerPro also takes a file path or URL to run the processor in a child process.
const isProcessorFunction = (
  processor: WorkerProProcessor,
): processor is ProcessorPro<unknown> => typeof processor === 'function'

/**
 * Builds a real worker that never fetches jobs.
 *
 * Fetching runs BullMQ's Lua scripts, which the unit tests' ioredis-mock cannot run.
 */
export const buildIdleWorkerPro = (
  RealWorkerPro: WorkerProClass,
  ...[name, processor, opts]: ConstructorParameters<WorkerProClass>
): WorkerPro<IActionJobData> => {
  if (!opts) {
    throw new TypeError('WorkerPro needs options with a Redis connection')
  }

  return new RealWorkerPro<IActionJobData>(name, processor, {
    ...opts,
    autorun: false,
  })
}

/**
 * Returns the processor that the code under test gave the last worker it built.
 */
export const lastWorkerProcessor = (
  workerConstructor: Mock<WorkerProClass>,
): ProcessorPro<IActionJobData> => {
  const processor = workerConstructor.mock.lastCall?.[1]

  if (!isProcessorFunction(processor)) {
    throw new TypeError('The last WorkerPro was built without a processor')
  }

  return processor
}

/**
 * Runs the last worker's processor on `job` and returns the Error it rejects with.
 */
export const lastWorkerRejection = async (
  workerConstructor: Mock<WorkerProClass>,
  job: JobPro<IActionJobData>,
): Promise<Error> => {
  try {
    await lastWorkerProcessor(workerConstructor)(job)
  } catch (error) {
    if (error instanceof Error) {
      return error
    }
  }

  throw new Error('Expected the processor to reject with an Error')
}
