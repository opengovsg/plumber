import type { IDynamicData, IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
import { UserFacingError } from '@/errors/user-facing-error'

import listTableColumns from '../../dynamic-data/list-table-columns'
import listTables from '../../dynamic-data/list-tables'
import listWorksheets from '../../dynamic-data/list-worksheets'

const mocks = vi.hoisted(() => ({
  validateCanAccessFile:
    vi.fn<
      (typeof import('../../common/file-privacy'))['validateCanAccessFile']
    >(),
}))

vi.mock(import('../../common/file-privacy'), () => ({
  validateCanAccessFile: mocks.validateCanAccessFile,
}))

vi.mock(import('../../common/auth-data'), () => ({
  extractAuthDataWithPlumberFolder: () => ({
    tenantKey: 'local-dev',
    folderId: 'FOLDER',
  }),
}))

describe.each<[string, IDynamicData]>([
  ['listTables', listTables],
  ['listWorksheets', listWorksheets],
  ['listTableColumns', listTableColumns],
])('%s', (_key, dynamicData) => {
  const validParameters = { fileId: 'file-1', tableId: '{table-1}' }

  beforeEach(() => {
    mocks.validateCanAccessFile.mockReset()
  })

  it('throws a config StepError on invalid parameters', async () => {
    const $ = fromPartial<IGlobalVariable>({
      step: { parameters: { fileId: 'not a file id!', tableId: '{table}' } },
    })

    const error = await dynamicData.run($).catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({ kind: 'config' })
    expect(mocks.validateCanAccessFile).not.toHaveBeenCalled()
  })

  it('rethrows a file access StepError as a UserFacingError with its name', async () => {
    mocks.validateCanAccessFile.mockRejectedValue(
      new StepError({
        name: 'File must be in your Plumber folder',
        solution: 'Move the file into your Plumber folder.',
        kind: 'config',
      }),
    )

    const $ = fromPartial<IGlobalVariable>({
      user: { email: 'user@open.gov.sg' },
      step: { parameters: validParameters },
    })

    const error = await dynamicData.run($).catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(UserFacingError)
    expect((error as Error).message).toBe('File must be in your Plumber folder')
  })

  it('rethrows any other file access error unchanged', async () => {
    const accessError = new Error('boom')
    mocks.validateCanAccessFile.mockRejectedValue(accessError)

    const $ = fromPartial<IGlobalVariable>({
      user: { email: 'user@open.gov.sg' },
      step: { parameters: validParameters },
    })

    await expect(dynamicData.run($)).rejects.toBe(accessError)
  })
})
