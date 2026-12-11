import type { ReactNode } from 'react'
import { createContext } from 'react'

import type { DrawerLink } from '@/components/Layout'

export interface LayoutNavigationProviderData {
  links: DrawerLink[]
  isDrawerOpen: boolean
  openDrawer: () => void
  closeDrawer: () => void
}

interface LayoutNavigationProviderProps {
  children: ReactNode
  value: LayoutNavigationProviderData
}

export const LayoutNavigationContext = createContext(
  {} as LayoutNavigationProviderData,
)

export const LayoutNavigationProvider = (
  props: LayoutNavigationProviderProps,
): JSX.Element => {
  const { children, value } = props

  return (
    <LayoutNavigationContext.Provider value={value}>
      {children}
    </LayoutNavigationContext.Provider>
  )
}
