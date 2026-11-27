import { chakra, Text } from '@chakra-ui/react'

import { buildSupportFormUrl } from '@/pages/AiBuilder/helpers'

/** One short line under the composer, on the start page and in chat. */
export default function ComposerDisclaimer({ chatId }: { chatId?: string }) {
  return (
    <Text
      fontSize="12px"
      lineHeight="16px"
      fontWeight={400}
      color="base.content.medium"
      textAlign="center"
    >
      This chat isn&apos;t saved, and AI can get things wrong. Need a hand?{' '}
      <chakra.a
        href={buildSupportFormUrl(chatId)}
        target="_blank"
        rel="noopener noreferrer"
        // A plain anchor, because the theme's Link styles every state in the brand colour.
        sx={{
          // Doubled class beats a global `a:link` rule.
          '&&, &&:link, &&:visited, &&:active, &&:focus-visible': {
            color: 'base.content.medium',
            textDecoration: 'underline',
            textDecorationColor: 'currentColor',
          },
          '&&:hover': {
            color: 'base.content.strong',
            textDecorationColor: 'currentColor',
          },
        }}
      >
        Contact us
      </chakra.a>
      .
    </Text>
  )
}
