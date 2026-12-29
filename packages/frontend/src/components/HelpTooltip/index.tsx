import { chakra, Icon, Tooltip } from '@chakra-ui/react'
import { BiSolidHelpCircle } from 'react-icons/bi'

import { POPOVER_MOTION_PROPS } from '@/theme/constants'

interface HelpTooltipProps {
  label: string
  ariaLabel: string
  // Spacing before the icon, in Chakra spacing units.
  ml?: number
}

export default function HelpTooltip(props: HelpTooltipProps): JSX.Element {
  const { label, ariaLabel, ml } = props

  return (
    <Tooltip
      label={label}
      placement="top"
      borderRadius="lg"
      px={3}
      py={2}
      maxW="20rem"
      hasArrow
      motionProps={POPOVER_MOTION_PROPS}
    >
      <chakra.button
        type="button"
        aria-label={ariaLabel}
        display="inline-flex"
        verticalAlign="middle"
        borderRadius="full"
        ml={ml}
        // Keeps focus in the field on click, so any open panel stays open.
        onMouseDown={(e) => e.preventDefault()}
        _focusVisible={{ boxShadow: 'outline' }}
      >
        <Icon
          as={BiSolidHelpCircle}
          boxSize={4}
          color="base.content.medium"
          aria-hidden
        />
      </chakra.button>
    </Tooltip>
  )
}
