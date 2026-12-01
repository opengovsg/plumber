import { Flex, Image, Text } from '@chakra-ui/react'
import type { ReactNode } from 'react'

import emptyStateHiding from '@/assets/empty-state-hiding.webp'

interface SearchEmptyStateProps {
  // Name what was searched, e.g. "No pipes found".
  title?: string
  subtitle?: ReactNode
  children?: ReactNode
}

export default function SearchEmptyState(
  props: SearchEmptyStateProps,
): JSX.Element {
  const { title = 'Nothing here', subtitle, children } = props

  return (
    <Flex
      flexDir="column"
      alignItems="center"
      justifyContent="center"
      gap={3}
      pt={6}
      pb={4}
      textAlign="center"
    >
      <Image
        src={emptyStateHiding}
        alt=""
        boxSize="160px"
        fit="contain"
        // The artwork has empty space below it, which pushes the title away.
        mb={-7}
      />
      <Flex flexDir="column" alignItems="center" gap="6px">
        <Text textStyle="subhead-1">{title}</Text>
        {subtitle && (
          <Text
            textStyle="body-2"
            color="base.content.medium"
            maxW="400px"
            sx={{ textWrap: 'balance' }}
          >
            {subtitle}
          </Text>
        )}
      </Flex>
      {children}
    </Flex>
  )
}
