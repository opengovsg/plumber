import type { IField, IJSONObject, ISubstep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { EditorStep } from '@/graphql/editor-flow'

// editor.ts transitively imports a React component that pulls in the
// LaunchDarkly React SDK, which has no ESM build resolvable under vitest.
vi.mock('launchdarkly-react-client-sdk', () => ({
  useLDClient: () => undefined,
  withLDProvider: () => (component: unknown) => component,
}))

import { withDefaultParameters } from '../editor'

const RECIPIENT_FIELD: IField = {
  key: 'destinationEmail',
  label: 'Recipient email(s)',
  type: 'string',
  required: true,
  tabs: {
    key: 'sendMode',
    value: 'combined',
    options: [
      { label: 'One email to all', value: 'combined' },
      { label: 'Individual email to each recipient', value: 'individual' },
    ],
  },
} as IField

function makeSubsteps(args: IField[]): ISubstep[] {
  return [{ key: 'setUpAction', name: 'Set up action', arguments: args }]
}

function makeStep(parameters: IJSONObject): EditorStep {
  return fromPartial<EditorStep>({
    id: 'step-1',
    createdAt: '1700000000000',
    parameters,
  })
}

// Serves every flag's default, so inputs stay visible and combined send stays on.
const getFlagValue = ((_flag: string, defaultValue: unknown) =>
  defaultValue) as never

describe('withDefaultParameters', () => {
  it('seeds a tabbed field default under the tab key', () => {
    const result = withDefaultParameters(
      makeStep({}),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      getFlagValue,
    )

    expect(result.parameters.sendMode).toEqual('combined')
  })

  it('does not override a tab value the step already has', () => {
    const result = withDefaultParameters(
      makeStep({ sendMode: 'individual' }),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      getFlagValue,
    )

    expect(result.parameters.sendMode).toEqual('individual')
  })

  it('replaces a tab value that is no longer one of the options', () => {
    const result = withDefaultParameters(
      makeStep({ sendMode: 'removedOption' }),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      getFlagValue,
    )

    expect(result.parameters.sendMode).toEqual('combined')
  })

  it('seeds the tab key even though the field itself has no static value', () => {
    const result = withDefaultParameters(
      makeStep({}),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      getFlagValue,
    )

    expect(result.parameters.destinationEmail).toBeUndefined()
    expect(result.parameters.sendMode).toEqual('combined')
  })

  it('still seeds a plain field value', () => {
    const result = withDefaultParameters(
      makeStep({}),
      makeSubsteps([
        { key: 'notify', type: 'boolean-radio', value: false } as IField,
      ]),
      'someAction',
      getFlagValue,
    )

    expect(result.parameters.notify).toEqual(false)
  })

  it('returns the same step when there is nothing to seed', () => {
    const step = makeStep({ subject: 'hello' })
    const result = withDefaultParameters(
      step,
      makeSubsteps([{ key: 'subject', type: 'string' } as IField]),
      'someAction',
      getFlagValue,
    )

    expect(result).toBe(step)
  })
})

describe('withDefaultParameters while combined send is paused', () => {
  // Serves the kill switch, and false for the input-visibility flags.
  const servingPauseFlag = (value: boolean | undefined) =>
    ((flag: string, defaultValue: unknown) =>
      flag === 'ses_combined_send_enabled'
        ? (value ?? defaultValue)
        : false) as never

  it('starts a new step on the first option that is not paused', () => {
    const result = withDefaultParameters(
      makeStep({}),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      servingPauseFlag(false),
    )

    expect(result.parameters.sendMode).toEqual('individual')
  })

  it('keeps a step already saved on the paused option', () => {
    const result = withDefaultParameters(
      makeStep({ sendMode: 'combined' }),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      servingPauseFlag(false),
    )

    expect(result.parameters.sendMode).toEqual('combined')
  })

  it('starts a new step on the default while the flag is on', () => {
    const result = withDefaultParameters(
      makeStep({}),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      servingPauseFlag(true),
    )

    expect(result.parameters.sendMode).toEqual('combined')
  })

  it('treats an unavailable flag as not paused, like the backend', () => {
    const result = withDefaultParameters(
      makeStep({}),
      makeSubsteps([RECIPIENT_FIELD]),
      'sendTransactionalEmail',
      servingPauseFlag(undefined),
    )

    expect(result.parameters.sendMode).toEqual('combined')
  })
})
