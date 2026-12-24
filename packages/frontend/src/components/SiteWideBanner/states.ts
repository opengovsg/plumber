import type { IconType } from 'react-icons'
import {
  BiSolidCheckCircle,
  BiSolidErrorCircle,
  BiSolidTime,
} from 'react-icons/bi'

import type { SiteBannerState } from './schema'

interface BannerStateStyle {
  label: string
  icon: IconType
  iconColor: string
  bg: string
  isDismissible: boolean
}

export const BANNER_STATE_STYLES: Record<SiteBannerState, BannerStateStyle> = {
  scheduled: {
    label: 'Scheduled maintenance',
    icon: BiSolidTime,
    iconColor: 'interaction.warning.hover',
    bg: 'interaction.warning-subtle.default',
    isDismissible: true,
  },
  // IMPORTANT: users must keep seeing a live disruption, so it cannot be closed.
  disruption: {
    label: 'Service disruption',
    icon: BiSolidErrorCircle,
    iconColor: 'interaction.critical.default',
    bg: 'interaction.critical-subtle.default',
    isDismissible: false,
  },
  resolved: {
    label: 'Fixed',
    icon: BiSolidCheckCircle,
    iconColor: 'interaction.success.default',
    bg: 'interaction.success-subtle.default',
    isDismissible: true,
  },
}
