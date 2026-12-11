import type { IField } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import { normalizeNullAttachments } from '../normalize-null-attachments'

const fields = [
  { key: 'subject', label: 'Subject', type: 'string' },
  { key: 'attachments', label: 'Attachments', type: 'attachment' },
  {
    key: 'rows',
    label: 'Rows',
    type: 'multirow',
    subFields: [
      { key: 'field', label: 'Field', type: 'string' },
      { key: 'files', label: 'Files', type: 'attachment' },
    ],
  },
] as IField[]

describe('normalizeNullAttachments', () => {
  it('replaces a null attachment field with an empty list', () => {
    expect(
      normalizeNullAttachments(fields, { subject: 'hi', attachments: null }),
    ).toEqual({ subject: 'hi', attachments: [] })
  })

  it('replaces null attachment fields inside multirow rows', () => {
    expect(
      normalizeNullAttachments(fields, {
        rows: [
          { field: 'a', files: null },
          { field: 'b', files: ['{{step.x.fields.y.answer}}'] },
        ],
      }),
    ).toEqual({
      rows: [
        { field: 'a', files: [] },
        { field: 'b', files: ['{{step.x.fields.y.answer}}'] },
      ],
    })
  })

  it.each([
    { label: 'a null non-attachment field', parameters: { subject: null } },
    { label: 'a missing attachment field', parameters: { subject: 'hi' } },
    {
      label: 'a non-null attachment field',
      parameters: { attachments: ['s3:b:k/a.pdf'] },
    },
  ])('leaves $label unchanged', ({ parameters }) => {
    expect(normalizeNullAttachments(fields, parameters)).toEqual(parameters)
  })

  it('returns the parameters unchanged when there are no fields', () => {
    const parameters = { attachments: null }
    expect(normalizeNullAttachments(undefined, parameters)).toBe(parameters)
  })
})
