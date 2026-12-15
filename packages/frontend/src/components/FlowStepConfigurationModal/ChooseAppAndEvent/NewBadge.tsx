import { Badge, type BadgeProps } from '@opengovsg/design-system-react'

const COMPACT_STYLES: BadgeProps = {
  h: 5,
  py: 0,
  px: 1.5,
  alignItems: 'center',
  fontSize: '0.625rem',
  fontWeight: 600,
  letterSpacing: '0.08em',
}

// Fixed height and centered text keep the label level with the title beside it.
const DEFAULT_STYLES: BadgeProps = {
  h: 5,
  py: 0,
  px: 2,
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
  fontSize: '0.75rem',
  lineHeight: 1,
  textTransform: 'none',
}

interface NewBadgeProps {
  isCompact?: boolean
  label?: string
}

export default function NewBadge(props: NewBadgeProps) {
  const { isCompact = false, label } = props

  return (
    <Badge
      bgColor="interaction.muted.main.active"
      color="primary.500"
      {...(isCompact ? COMPACT_STYLES : DEFAULT_STYLES)}
    >
      {label ?? (isCompact ? 'NEW' : 'New')}
    </Badge>
  )
}
