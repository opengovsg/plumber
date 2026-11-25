const NAMESPACE = 'plumber'
const makeKey = (key: string) => `${NAMESPACE}.${key}`

export const setItem = (key: string, value: string) =>
  localStorage.setItem(makeKey(key), value)

export const getItem = (key: string) => localStorage.getItem(makeKey(key))

export const setItemForSession = (key: string, value: string) =>
  sessionStorage.setItem(makeKey(key), value)

export const getItemForSession = (key: string) =>
  sessionStorage.getItem(makeKey(key))
