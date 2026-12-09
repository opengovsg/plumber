export const pulsingBoxStyles = {
  animation: 'pulse 2s infinite',
  '@keyframes pulse': {
    '0%': {
      boxShadow: '#f9dde9 0px 0px 0px 0px',
      transform: 'scale(1)',
    },
    '70%': {
      boxShadow: '#f9dde9 0px 0px 0px 3px',
      transform: 'scale(1.02)',
    },
    '100%': {
      transform: 'scale(1)',
    },
  },
}

// primary.400 (#df588f). Keyframes cannot read Chakra tokens, so the RGB is inlined.
const PULSE_RGB = '223, 88, 143'

export const triggerFirstPulsingBoxStyles = {
  animation: 'triggerPulse 2s ease-out infinite',
  '@keyframes triggerPulse': {
    '0%': {
      boxShadow: `0 0 0 0 rgba(${PULSE_RGB}, 0.45)`,
    },
    '70%': {
      boxShadow: `0 0 0 8px rgba(${PULSE_RGB}, 0)`,
    },
    '100%': {
      boxShadow: `0 0 0 0 rgba(${PULSE_RGB}, 0)`,
    },
  },
  '@media (prefers-reduced-motion: reduce)': {
    animation: 'none',
  },
}
