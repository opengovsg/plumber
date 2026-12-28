import { Box, CloseButton, Flex, Icon, Link, Text } from '@chakra-ui/react'
import { useCallback, useContext, useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'

import { BANNER_TEXT_FLAG, SITE_BANNER_FLAG } from '@/config/flags'
import { LaunchDarklyContext } from '@/contexts/LaunchDarkly'
import {
  getItem,
  getItemForSession,
  setItem,
  setItemForSession,
} from '@/helpers/storage'

import type { Banner } from './schema'
import { bannerFlagsSchema } from './schema'
import { BANNER_STATE_STYLES } from './states'

const HIDE_BANNER_KEY = 'hide-banner'

// The legacy id is its text, which staff reuse. Remembering it across sessions
// would hide a reused notice for good.
const DISMISSAL_STORAGE = {
  structured: { get: getItem, set: setItem },
  legacy: { get: getItemForSession, set: setItemForSession },
}

const BannerLink = ({ label, href }: { label: string; href: string }) => {
  const linkProps = href.startsWith('/')
    ? { as: RouterLink, to: href }
    : { href, isExternal: true }

  return (
    <Link
      {...linkProps}
      fontWeight={500}
      textDecoration="underline"
      // IMPORTANT: layouts colour every nested link pink with an ancestor selector.
      sx={{ '&&, &&:hover': { color: 'inherit' } }}
    >
      {label}
    </Link>
  )
}

const StructuredBannerContent = ({
  banner,
}: {
  banner: Extract<Banner, { kind: 'structured' }>
}) => {
  const style = BANNER_STATE_STYLES[banner.state]
  const sentences = [banner.when, banner.impact, banner.next].filter(Boolean)

  return (
    <>
      <Icon
        as={style.icon}
        boxSize={5}
        color={style.iconColor}
        flexShrink={0}
      />
      <Text textStyle="body-1" color="base.content.strong">
        <Text as="span" fontWeight={700}>
          {style.label}
        </Text>{' '}
        {sentences.join(' ')}{' '}
        {banner.link && (
          <BannerLink label={banner.link.label} href={banner.link.href} />
        )}
      </Text>
    </>
  )
}

const getBannerAppearance = (banner: Banner) => {
  if (banner.kind === 'legacy') {
    return { bg: 'primary.700', color: 'white', isDismissible: true }
  }

  const { bg, isDismissibleByDefault } = BANNER_STATE_STYLES[banner.state]

  return {
    bg,
    color: 'base.content.strong',
    isDismissible: banner.dismissible ?? isDismissibleByDefault,
  }
}

const SiteWideBanner = () => {
  const { getFlagValue } = useContext(LaunchDarklyContext)

  const [dismissedId, setDismissedId] = useState<string | null>(null)

  const banner = useMemo(() => {
    const siteBanner: unknown = getFlagValue(SITE_BANNER_FLAG, null)
    const legacyText: unknown = getFlagValue(BANNER_TEXT_FLAG, '')

    return bannerFlagsSchema.parse({ siteBanner, legacyText })
  }, [getFlagValue])

  const closeBanner = useCallback(() => {
    if (!banner) {
      return
    }

    DISMISSAL_STORAGE[banner.kind].set(HIDE_BANNER_KEY, banner.id)
    setDismissedId(banner.id)
  }, [banner])

  if (!banner) {
    return null
  }

  const { bg, color, isDismissible } = getBannerAppearance(banner)

  const isDismissed =
    dismissedId === banner.id ||
    DISMISSAL_STORAGE[banner.kind].get(HIDE_BANNER_KEY) === banner.id

  if (isDismissible && isDismissed) {
    return null
  }

  return (
    <Flex
      as="aside"
      aria-label="Site notice"
      maxW="100vw"
      py="0.75rem"
      px="3.5rem"
      gap="0.625rem"
      bg={bg}
      color={color}
      justifyContent="center"
      alignItems="center"
      textAlign="center"
      position="relative"
      sx={{ a: { marginX: '4px' } }}
    >
      {banner.kind === 'legacy' ? (
        <Box sx={{ a: { color: 'white', textDecoration: 'underline' } }}>
          {banner.message}
        </Box>
      ) : (
        <StructuredBannerContent banner={banner} />
      )}
      {isDismissible && (
        <CloseButton
          aria-label="Close notice"
          position="absolute"
          variant="ghost"
          size="sm"
          onClick={closeBanner}
          right="1rem"
        />
      )}
    </Flex>
  )
}

export default SiteWideBanner
