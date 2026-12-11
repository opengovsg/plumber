import * as URLS from '@/config/urls'

export const getLoginRedirectHref = (
  pathnameAndSearch: string = window.location.pathname + window.location.search,
): string => URLS.ADD_REDIRECT_TO_LOGIN(encodeURIComponent(pathnameAndSearch))

export const redirectToLogin = (): void => {
  window.location.href = getLoginRedirectHref()
}
