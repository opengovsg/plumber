import { GraphQLError } from 'graphql/error'

const LOGIN_REJECTED_ERROR_CODE = 'LOGIN_REJECTED'

// Expected login outcome, such as a wrong OTP. The frontend skips error tracking for this code.
export class LoginRejectedError extends GraphQLError {
  constructor(message: string) {
    super(message, {
      extensions: {
        code: LOGIN_REJECTED_ERROR_CODE,
        message,
      },
    })
  }
}
