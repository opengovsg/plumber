import { ForbiddenError } from '@/errors/graphql-errors'
import App from '@/models/app'

// IMPORTANT: system-added connection data (e.g. the Databricks schema in
// screenName) must come only from server code.
export const throwIfSystemAddedApp = async (
  appKey: string,
  message: string,
): Promise<void> => {
  const app = await App.findOneByKey(appKey)

  if (app.auth?.connectionType === 'system-added') {
    throw new ForbiddenError(message)
  }
}
