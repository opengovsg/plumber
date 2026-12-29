import {
  Box,
  Code,
  Divider,
  IconButton,
  Link,
  List,
  ListItem,
  Table,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
  useClipboard,
} from '@chakra-ui/react'
import { useMemo } from 'react'
import { MdCheck, MdContentCopy } from 'react-icons/md'
import { Streamdown } from 'streamdown'

const extractText = (node: React.ReactNode): string => {
  if (typeof node === 'string') {
    return node
  }

  if (typeof node === 'number') {
    return String(node)
  }

  if (Array.isArray(node)) {
    return node.map(extractText).join('')
  }

  if (node !== null && typeof node === 'object' && 'props' in node) {
    return extractText((node as React.ReactElement).props.children)
  }

  return ''
}

const CodeBlock = (props: React.ComponentProps<'pre'>) => {
  const { onCopy, hasCopied } = useClipboard(extractText(props.children))

  return (
    <Box position="relative" my={4} width="100%">
      <IconButton
        aria-label="Copy code"
        icon={hasCopied ? <MdCheck /> : <MdContentCopy />}
        size="xs"
        variant="clear"
        colorScheme="gray"
        position="absolute"
        top={2}
        right={2}
        onClick={onCopy}
        zIndex={1}
      />
      <Box
        as="pre"
        p={4}
        pr={10}
        bg="gray.100"
        borderRadius="md"
        overflowX="auto"
        fontSize="sm"
        whiteSpace="pre-wrap"
        {...props}
      />
    </Box>
  )
}

// Outer block margins would pad the message bubble. The app renders
// client-side only, so Emotion's SSR warning about :first-child does not apply.
const SSR_SAFE =
  '/* emotion-disable-server-rendering-unsafe-selector-warning-please-do-not-use-this-the-warning-exists-for-a-reason */'

const HEADING = ':is(h1, h2, h3, h4, h5, h6)'
const TITLE = `:is(h1, h2, h3, h4):not(${HEADING} ~ *)`

const REPLY_STYLES = {
  [`& > div > :first-child${SSR_SAFE}`]: { mt: 0 },
  [`& > div > :last-child${SSR_SAFE}`]: { mb: 0 },
  // The reply's first heading is its title. h5 and h6 are excluded because
  // the AI writes "##### Step N" headings that must share one size.
  [`& > div > ${TITLE}, & > div > ${TITLE} > span`]: {
    fontSize: '1.25rem',
    lineHeight: '1.75rem',
    fontWeight: 600,
    letterSpacing: '-0.014em',
    mb: 2,
  },
}

interface ChakraStreamdownProps {
  children: string
  isAnimating?: boolean
}

export const ChakraStreamdown = ({
  children,
  isAnimating = false,
}: ChakraStreamdownProps) => {
  // Memoize components to prevent unnecessary re-renders during streaming
  const components = useMemo(
    () => ({
      h1: (props: React.ComponentProps<typeof Text>) => (
        <Text
          as="h1"
          textStyle="h6"
          fontWeight={600}
          mt={8}
          mb={2}
          {...props}
        />
      ),
      h2: (props: React.ComponentProps<typeof Text>) => (
        <Text
          as="h2"
          textStyle="h6"
          fontWeight={600}
          mt={8}
          mb={2}
          {...props}
        />
      ),
      h3: (props: React.ComponentProps<typeof Text>) => (
        <Text
          as="h3"
          textStyle="h6"
          fontWeight={600}
          mt={8}
          mb={2}
          {...props}
        />
      ),
      h4: (props: React.ComponentProps<typeof Text>) => (
        <Text
          as="h4"
          textStyle="h6"
          fontWeight={600}
          color="base.content.strong"
          mt={8}
          mb={2}
          {...props}
        />
      ),
      h5: (props: React.ComponentProps<typeof Text>) => (
        <Text
          as="h5"
          textStyle="subhead-1"
          fontWeight={600}
          color="base.content.strong"
          mt={6}
          mb={1}
          {...props}
        />
      ),
      h6: (props: React.ComponentProps<typeof Text>) => (
        <Text
          as="h6"
          textStyle="caption-1"
          color="base.content.medium"
          textTransform="uppercase"
          letterSpacing="0.04em"
          mt={6}
          mb={1}
          {...props}
        />
      ),
      // pre-line keeps single newlines, so "Label: value" lines stay on separate rows.
      p: (props: React.ComponentProps<typeof Text>) => (
        <Text mb={3} lineHeight={1.6} whiteSpace="pre-line" {...props} />
      ),
      strong: (props: React.ComponentProps<'strong'>) => (
        <Box as="strong" fontWeight={500} display="inline" {...props} />
      ),
      blockquote: (props: React.ComponentProps<'blockquote'>) => (
        <Box
          as="blockquote"
          my={4}
          px={4}
          py={3}
          bg="secondary.50"
          border="1px solid"
          borderColor="secondary.100"
          borderLeft="3px solid"
          borderLeftColor="secondary.300"
          borderRadius="md"
          sx={{ '& p': { mb: 2 } }}
          {...props}
        />
      ),
      code: (props: React.ComponentProps<typeof Code>) => (
        <Code
          bg="secondary.50"
          color="secondary.700"
          border="1px solid"
          borderColor="secondary.100"
          borderRadius="md"
          px={1.5}
          fontFamily="body"
          fontSize="0.875em"
          fontWeight={500}
          sx={{
            'pre &': {
              bg: 'transparent',
              border: 'none',
              p: 0,
              fontFamily: 'mono',
            },
          }}
          {...props}
        />
      ),
      a: (props: React.ComponentProps<typeof Link>) => (
        <Link isExternal textDecoration="underline" {...props} />
      ),
      ul: (props: React.ComponentProps<typeof List>) => (
        <List styleType="disc" spacing={1.5} pl={5} mb={3} {...props} />
      ),
      ol: (props: React.ComponentProps<typeof List>) => (
        <List
          as="ol"
          styleType="decimal"
          spacing={1.5}
          pl={5}
          mb={3}
          sx={{ 'li > ol': { listStyleType: 'lower-alpha' } }}
          {...props}
        />
      ),
      li: (props: React.ComponentProps<typeof ListItem>) => (
        <ListItem
          lineHeight={1.6}
          sx={{ '& > p': { mb: 1 }, '& > ul, & > ol': { mt: 1.5, mb: 0 } }}
          {...props}
        />
      ),
      hr: () => <Divider my={6} borderColor="secondary.100" />,
      table: (props: React.ComponentProps<typeof Table>) => (
        <Box overflowX="auto" mb={4}>
          <Table variant="simple" size="sm" {...props} />
        </Box>
      ),
      thead: (props: React.ComponentProps<typeof Thead>) => (
        <Thead {...props} />
      ),
      tbody: (props: React.ComponentProps<typeof Tbody>) => (
        <Tbody {...props} />
      ),
      tr: (props: React.ComponentProps<typeof Tr>) => <Tr {...props} />,
      th: (props: React.ComponentProps<typeof Th>) => <Th {...props} />,
      td: (props: React.ComponentProps<typeof Td>) => <Td {...props} />,
      pre: (props: React.ComponentProps<'pre'>) => <CodeBlock {...props} />,
    }),
    [],
  )

  return (
    <Box sx={REPLY_STYLES}>
      <Streamdown isAnimating={isAnimating} components={components}>
        {children}
      </Streamdown>
    </Box>
  )
}
