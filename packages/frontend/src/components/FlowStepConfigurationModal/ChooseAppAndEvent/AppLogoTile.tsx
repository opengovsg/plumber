import { Flex, Icon, Image } from '@chakra-ui/react'
import type { ElementType } from 'react'
import { BiArrowFromRight } from 'react-icons/bi'

const SIZES = {
  sm: { tile: '30px', logo: '22px' },
  md: { tile: 8, logo: 7 },
  compact: { tile: 7, logo: '22px' },
}

interface AppLogoTileProps {
  src?: string
  // Used for apps without a logo file, e.g. toolbox actions.
  icon?: ElementType
  size?: keyof typeof SIZES
  isDisabled?: boolean
  hasBorder?: boolean
}

/**
 * Logos differ in aspect ratio and built-in padding. A fixed box with a
 * contained image makes them read at the same visual size.
 */
export default function AppLogoTile(props: AppLogoTileProps): JSX.Element {
  const {
    src,
    icon,
    size = 'md',
    isDisabled = false,
    hasBorder = false,
  } = props

  const { tile, logo } = SIZES[size]

  const fallbackIcon = (
    <Icon
      boxSize={logo}
      as={icon ?? BiArrowFromRight}
      color={isDisabled ? 'base.content.default' : 'primary.500'}
    />
  )

  return (
    <Flex
      boxSize={tile}
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      {...(hasBorder && {
        borderWidth: '1px',
        borderColor: 'base.divider.medium',
        borderRadius: 'md',
        bg: 'white',
      })}
    >
      {icon || !src ? (
        fallbackIcon
      ) : (
        <Image
          src={src}
          boxSize={logo}
          fit="contain"
          alt=""
          style={{ filter: isDisabled ? 'grayscale(100%)' : 'none' }}
          fallback={fallbackIcon}
        />
      )}
    </Flex>
  )
}
