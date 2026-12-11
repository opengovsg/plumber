import { WEBHOOK_TESTER_HOSTNAME } from '../config'
import { wait } from './timeout'

export const checkWebhook = async (
  path: string,
  data: Record<string, unknown>,
) => {
  await wait(1000)
  const res = await fetch(`${WEBHOOK_TESTER_HOSTNAME}/${path}`)
  const json = await res.json()

  if (!json) {
    return false
  }

  for (const key in data) {
    if (json[key] !== data[key]) {
      return false
    }
  }

  return true
}

export const fetchKeyValue = async (
  path: string,
): Promise<(Record<string, unknown> & { timestamp: number }) | null> => {
  await wait(1000)
  const res = await fetch(`${WEBHOOK_TESTER_HOSTNAME}/${path}`)
  const json = await res.json()

  if (!json) {
    return null
  }

  return json
}
