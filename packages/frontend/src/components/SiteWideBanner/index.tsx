import { CloseButton, Flex, Icon, Link, Text } from '@chakra-ui/react'
import { useCallback, useContext, useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'

import { SITE_BANNER_FLAG } from '@/config/flags'
import { LaunchDarklyContext } from '@/contexts/LaunchDarkly'
import { getItem, setItem } from '@/helpers/storage'

import type { Banner } from './schema'
import { siteBannerFlagSchema } from './schema'
import { BANNER_STATE_STYLES } from './states'

const HIDE_BANNER_KEY = 'hide-banner'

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

const BannerContent = ({ banner }: { banner: Banner }) => {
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

const SiteWideBanner = () => {
  const { getFlagValue } = useContext(LaunchDarklyContext)

  const [dismissedId, setDismissedId] = useState<string | null>(null)

  const banner = useMemo(() => {
    const siteBanner: unknown = getFlagValue(SITE_BANNER_FLAG, null)

    return siteBannerFlagSchema.parse(siteBanner)
  }, [getFlagValue])

  const closeBanner = useCallback(() => {
    if (!banner) {
      return
    }

    setItem(HIDE_BANNER_KEY, banner.id)
    setDismissedId(banner.id)
  }, [banner])

  if (!banner) {
    return null
  }

  const { bg, isDismissibleByDefault } = BANNER_STATE_STYLES[banner.state]
  const isDismissible = banner.dismissible ?? isDismissibleByDefault

  const isDismissed =
    dismissedId === banner.id || getItem(HIDE_BANNER_KEY) === banner.id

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
      color="base.content.strong"
      justifyContent="center"
      alignItems="center"
      textAlign="center"
      position="relative"
      sx={{ a: { marginX: '4px' } }}
    >
      <BannerContent banner={banner} />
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
