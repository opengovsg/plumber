import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'

import roundtoDecimalPlacesAction from '../actions/round-to-decimal-places'

const mocks = vi.hoisted(() => ({
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.logError,
  },
}))

describe('perform calculation', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = fromPartial<IGlobalVariable>({
      app: {
        name: 'formatter',
      },
      step: {
        position: 2,
        parameters: {},
      },
      setActionItem: mocks.setActionItem,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it.each([
    // Round off
    {
      params: { value: '1.234', op: 'roundOff', toDecimalPlaces: '2' },
      expectedResult: '1.23',
    },
    {
      params: { value: '1.235', op: 'roundOff', toDecimalPlaces: '2' },
      expectedResult: '1.24',
    },
    {
      params: { value: '-1.235', op: 'roundOff', toDecimalPlaces: '2' },
      expectedResult: '-1.24',
    },
    {
      params: { value: '1.235', op: 'roundOff', toDecimalPlaces: '5' },
      expectedResult: '1.23500',
    },
    {
      params: { value: '1.235', op: 'roundOff', toDecimalPlaces: '0' },
      expectedResult: '1',
    },
    {
      params: { value: '2', op: 'roundOff', toDecimalPlaces: '0' },
      expectedResult: '2',
    },
    // Round up
    {
      params: { value: '1.234', op: 'roundUp', toDecimalPlaces: '2' },
      expectedResult: '1.24',
    },
    {
      params: { value: '1.235', op: 'roundUp', toDecimalPlaces: '2' },
      expectedResult: '1.24',
    },
    {
      params: { value: '-1.235', op: 'roundUp', toDecimalPlaces: '2' },
      expectedResult: '-1.24',
    },
    {
      params: { value: '1.235', op: 'roundUp', toDecimalPlaces: '5' },
      expectedResult: '1.23500',
    },
    {
      params: { value: '1.235', op: 'roundUp', toDecimalPlaces: '0' },
      expectedResult: '2',
    },
    {
      params: { value: '2', op: 'roundUp', toDecimalPlaces: '0' },
      expectedResult: '2',
    },
    // Round down
    {
      params: { value: '1.234', op: 'roundDown', toDecimalPlaces: '2' },
      expectedResult: '1.23',
    },
    {
      params: { value: '1.235', op: 'roundDown', toDecimalPlaces: '2' },
      expectedResult: '1.23',
    },
    {
      params: { value: '-1.235', op: 'roundDown', toDecimalPlaces: '2' },
      expectedResult: '-1.23',
    },
    {
      params: { value: '1.235', op: 'roundDown', toDecimalPlaces: '5' },
      expectedResult: '1.23500',
    },
    {
      params: { value: '1.235', op: 'roundDown', toDecimalPlaces: '0' },
      expectedResult: '1',
    },
    {
      params: { value: '2', op: 'roundDown', toDecimalPlaces: '0' },
      expectedResult: '2',
    },
  ])(
    'can $params.op $params.value to $params.toDecimalPlaces decimal places',
    async ({ params, expectedResult }) => {
      $.step.parameters = params
      await roundtoDecimalPlacesAction.run($)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: { result: expectedResult },
      })
    },
  )

  it.each([
    { value: 'not a number', op: 'roundUp', toDecimalPlaces: '2' },
    { value: '', op: 'roundUp', toDecimalPlaces: '2' },
    { value: '2.1234', op: 'not an op', toDecimalPlaces: '2' },
    { value: '2.1234', op: '', toDecimalPlaces: '2' },
    { value: '2.1234', op: 'roundOff', toDecimalPlaces: 'not a number' },
    { value: '2.1234', op: 'roundOff', toDecimalPlaces: '-1' },
    { value: '2.1234', op: 'roundOff', toDecimalPlaces: '2.6' },
    { value: '2.1234', op: 'roundOff', toDecimalPlaces: '' },
  ])(
    'rejects bad parameters (value = $value, op = $op, toDecimalPlaces = $toDecimalPlaces)',
    async (params) => {
      $.step.parameters = params

      try {
        await roundtoDecimalPlacesAction.run($)
        expect.unreachable()
      } catch (error) {
        if (error instanceof StepError) {
          expect(error.message).toStrictEqual(
            expect.stringContaining('Configuration problem: '),
          )
          expect(error.kind).toBe('config')
        } else {
          expect.unreachable()
        }
      }
    },
  )

  it('treats a Big.js error as config', async () => {
    // Big.js caps decimal places at 1e6, which the field schema does not check.
    $.step.parameters = {
      value: '1.5',
      op: 'roundOff',
      toDecimalPlaces: '1000001',
    }
    await expect(roundtoDecimalPlacesAction.run($)).rejects.toMatchObject({
      message: expect.stringContaining(
        "Error performing rounding: 'Invalid decimal places'",
      ),
      kind: 'config',
    })
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  it('treats a non-Big.js Error as internal without logging it', async () => {
    $.step.parameters = { value: '1.5', op: 'roundOff', toDecimalPlaces: '0' }
    mocks.setActionItem.mockImplementationOnce(() => {
      throw new TypeError('boom')
    })
    const result = roundtoDecimalPlacesAction.run($)
    await expect(result).rejects.toMatchObject({
      message: expect.stringContaining("Error performing rounding: 'boom'"),
      kind: 'internal',
    })
    await expect(result).rejects.toThrow(
      'There was an unexpected problem. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
    )
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  it('treats a thrown non-Error value as internal without logging it', async () => {
    $.step.parameters = { value: '1.5', op: 'roundOff', toDecimalPlaces: '0' }
    mocks.setActionItem.mockImplementationOnce(() => {
      throw 'not an Error'
    })
    const result = roundtoDecimalPlacesAction.run($)
    await expect(result).rejects.toMatchObject({ kind: 'internal' })
    await expect(result).rejects.toThrow(
      'There was an unexpected problem. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
    )
    expect(mocks.logError).not.toHaveBeenCalled()
  })
})
