export class UserFacingError extends Error {
  // REST responses use this as the HTTP status. GraphQL ignores it.
  readonly status: number

  constructor(message: string, options: { status?: number } = {}) {
    super(message)
    this.name = 'UserFacingError'
    this.status = options.status ?? 400
  }
}
