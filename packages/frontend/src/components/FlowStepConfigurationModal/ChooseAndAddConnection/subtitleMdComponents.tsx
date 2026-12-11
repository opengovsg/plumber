import { Link } from '@chakra-ui/react'
import type { Components } from 'react-markdown'

import { infoboxMdComponents } from '../../MarkdownRenderer/CustomMarkdownComponents'

export const subtitleMdComponents: Components = {
  ...infoboxMdComponents,
  a: ({ ...props }) => (
    <Link
      // IMPORTANT: The modal sets a pink color on descendant anchors.
      // Doubling the class raises specificity above that rule.
      sx={{ '&&': { color: 'inherit' } }}
      _hover={{ color: 'base.content.default' }}
      textDecoration="underline"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    />
  ),
}
