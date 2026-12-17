import { describe, expect, it } from 'vitest'

import schema from '../../auth/schema'

describe('gathersg auth schema', () => {
  describe('valid cases', () => {
    it('accepts both updatedBy and createdBy when updatedBy has email', () => {
      const result = schema.safeParse({
        updatedBy: {
          email: 'updater@example.com',
          name: 'Updater',
        },
        createdBy: {
          email: 'creator@example.com',
          name: 'Creator',
        },
      })

      expect(result.success).toBe(true)
    })

    it('accepts FormSG createdBy with formsg data', () => {
      const result = schema.safeParse({
        createdBy: {
          name: 'FormSG',
        },
        formsg: {
          formId: 'form-123',
          submissionId: 'submission-456',
        },
      })

      expect(result.success).toBe(true)
    })
  })

  describe('empty string validation', () => {
    it('rejects updatedBy with empty email', () => {
      const result = schema.safeParse({
        updatedBy: {
          email: '',
          name: 'John Doe',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects updatedBy with empty name', () => {
      const result = schema.safeParse({
        updatedBy: {
          email: 'user@example.com',
          name: '',
        },
      })

      expect(result.success).toBe(false)
    })

    it('rejects createdBy with empty name', () => {
      const result = schema.safeParse({
        createdBy: {
          email: 'user@example.com',
          name: '',
        },
      })

      expect(result.success).toBe(false)
    })
  })

  describe('precedence logic', () => {
    it('prioritizes updatedBy.email when both updatedBy and createdBy exist', () => {
      // This should pass because updatedBy has email, even though createdBy doesn't
      const result = schema.safeParse({
        updatedBy: {
          email: 'updater@example.com',
          name: 'Updater',
        },
        createdBy: {
          name: 'Creator',
        },
      })

      expect(result.success).toBe(true)
    })

    it('validates updatedBy.email presence when both exist', () => {
      // This should fail because updatedBy doesn't have email
      const result = schema.safeParse({
        updatedBy: {
          name: 'Updater',
        },
        createdBy: {
          email: 'creator@example.com',
          name: 'Creator',
        },
      })

      expect(result.success).toBe(false)
    })
  })
})
