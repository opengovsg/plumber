const NAMESPACE = 'plumber'
const makeKey = (key: string) => `${NAMESPACE}.${key}`

export const setItem = (key: string, value: string) =>
  localStorage.setItem(makeKey(key), value)

export const getItem = (key: string) => localStorage.getItem(makeKey(key))
