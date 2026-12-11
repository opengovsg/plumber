import { Box } from '@chakra-ui/react'
import { ThemeProvider as ChakraThemeProvider } from '@opengovsg/design-system-react'
import { useRef } from 'react'

import { useDefaultZoom } from '@/hooks/useGovtBrowser'
import { useHandleDynamicLoadError } from '@/hooks/useHandleDynamicLoadError'

import { theme as chakraTheme } from '../../theme'

interface ThemeProviderProps {
  children: React.ReactNode
}

const ThemeProvider = ({
  children,
}: ThemeProviderProps): React.ReactElement => {
  // This is a workaround to fix the issue of toasts appearing behind modal overlays
  const ref = useRef<HTMLDivElement>(null)
  useDefaultZoom()
  useHandleDynamicLoadError()

  return (
    <ChakraThemeProvider
      theme={chakraTheme}
      toastOptions={{
        portalProps: {
          containerRef: ref,
        },
      }}
    >
      <Box display="flex" flexDir="column" minH="100vh" ref={ref}>
        {children}
      </Box>
    </ChakraThemeProvider>
  )
}

export default ThemeProvider
