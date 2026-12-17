import { describe, expect, it } from 'vitest'

import { findConnectionForFormUrl } from '../helpers'

const FORM_ID = '654ab1234abc1a012345f1e0'
const OTHER_FORM_ID = '111111111111111111111111'

const connection = (formId: string, title: string) => ({
  name: `${formId} - ${title}`,
  value: `conn-${formId}`,
})

describe(findConnectionForFormUrl, () => {
  it('returns the connection whose form ID matches the shared URL', () => {
    const connections = [
      connection(OTHER_FORM_ID, 'Other form'),
      connection(FORM_ID, 'My form'),
    ]

    expect(
      findConnectionForFormUrl(
        connections,
        `https://form.gov.sg/${FORM_ID}`,
      ),
    ).toBe(connections[1])
  })

  it('matches across environments and letter case', () => {
    const connections = [
      connection(FORM_ID.toUpperCase(), '[STAGING] My form'),
    ]

    expect(
      findConnectionForFormUrl(
        connections,
        `https://stg.form.gov.sg/${FORM_ID}`,
      ),
    ).toBe(connections[0])
  })

  it('returns undefined when no connection matches the form', () => {
    expect(
      findConnectionForFormUrl(
        [connection(OTHER_FORM_ID, 'Other form')],
        `https://form.gov.sg/${FORM_ID}`,
      ),
    ).toBeUndefined()
  })

  it('returns undefined when the URL has no form ID', () => {
    expect(
      findConnectionForFormUrl(
        [connection(FORM_ID, 'My form')],
        'https://form.gov.sg/',
      ),
    ).toBeUndefined()
  })
})
