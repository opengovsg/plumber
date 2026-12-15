const DATABRICKS_AUTH_TOKEN_REDIS_PREFIX = 'databricks:authToken:'

export const databricksAuthTokenRedisKey = (input: {
  clientId: string
  serverHostname: string
}): string =>
  DATABRICKS_AUTH_TOKEN_REDIS_PREFIX +
  encodeURIComponent(input.clientId) +
  ':' +
  encodeURIComponent(input.serverHostname)
