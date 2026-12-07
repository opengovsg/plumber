import { Icon, Tooltip } from '@chakra-ui/react'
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
      <span
        // Keeps focus in the field so any open panel stays open.
        onMouseDown={(e) => e.preventDefault()}
        style={{
          display: 'inline-flex',
          verticalAlign: 'middle',
          marginLeft: ml === undefined ? undefined : `${ml * 0.25}rem`,
        }}
      >
        <Icon
          as={BiSolidHelpCircle}
          boxSize={4}
          color="base.content.medium"
          aria-label={ariaLabel}
        />
      </span>
    </Tooltip>
  )
}
