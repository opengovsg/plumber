import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import type { EditorStep } from '@/graphql/editor-flow'
import { buildEditorStep } from '@/test/build-editor-step'

import { shouldCreateEmptyStep } from '../utils'

const plain = (id: string): EditorStep =>
  buildEditorStep({ id, appKey: 'postman', key: 'sendTransactionalEmail' })

// A marker-less if-then (if-then V1) as the editor receives one: GraphQL sends
// the marker as null rather than leaving it out.
const ifThenV1 = (id: string): EditorStep =>
  buildEditorStep({ id, appKey: 'toolbox', key: 'ifThen' })

// GET_FLOW never omits the marker key, but the check also tolerates a config without it.
const ifThenV1NoConfig = (id: string): EditorStep =>
  fromAny({ id, appKey: 'toolbox', key: 'ifThen' })

const ifThenV2 = (id: string): EditorStep =>
  buildEditorStep({
    id,
    appKey: 'toolbox',
    key: 'ifThen',
    config: { endStepId: id },
  })

describe(shouldCreateEmptyStep, () => {
  it('is true when deleting the last step of an if-then V1 branch abutting the next branch', () => {
    expect(shouldCreateEmptyStep(ifThenV1('a'), ifThenV1('b'))).toBe(true)
  })

  it('is true when deleting the last step of the last if-then V1 branch', () => {
    expect(shouldCreateEmptyStep(ifThenV1('a'), undefined)).toBe(true)
  })

  it('is true for an if-then V1 whose config carries no marker key at all', () => {
    expect(shouldCreateEmptyStep(ifThenV1NoConfig('a'), undefined)).toBe(true)
  })

  it('is false when a non-if-then step follows (not the last step in the branch)', () => {
    expect(shouldCreateEmptyStep(ifThenV1('a'), plain('b'))).toBe(false)
  })

  it('is false when the previous step is not an if-then', () => {
    expect(shouldCreateEmptyStep(plain('a'), ifThenV1('b'))).toBe(false)
  })

  it('is false when there is no previous step', () => {
    expect(shouldCreateEmptyStep(undefined, ifThenV1('b'))).toBe(false)
  })

  it('is false when the previous step is an explicit if-then V2 block (its marker is repaired server-side)', () => {
    expect(shouldCreateEmptyStep(ifThenV2('a'), ifThenV2('b'))).toBe(false)
    expect(shouldCreateEmptyStep(ifThenV2('a'), undefined)).toBe(false)
  })
})
