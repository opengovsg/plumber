import { Box, keyframes } from '@chakra-ui/react'

// Shapes share a centre and an area, so they look the same size as they turn.
// The triangle gets 8% less area because its height makes it read larger.
// Each turns by its symmetry angle, so it lands on a new face like a rolled die.
const SHAPES = [
  { d: 'M8.00 3.07 L12.27 10.47 L3.73 10.47 Z', roll: '120deg' },
  { d: 'M8.00 3.59 L12.41 8.00 L8.00 12.41 L3.59 8.00 Z', roll: '90deg' },
  {
    d: 'M8.00 3.90 L11.90 6.73 L10.41 11.32 L5.59 11.32 L4.10 6.73 Z',
    roll: '72deg',
  },
]

// A round stroke softens every corner by the same radius.
const CORNER_STROKE = 2.8

// The stagger is long enough for the shapes to read as a wave, with a short rest before it repeats.
const CYCLE = '1.5s'
const STAGGER_S = 0.18

// Equal rise and fall reads as gravity. A small rebound keeps the landing from feeling stiff.
const hop = keyframes`
  0% { translate: 0 0; animation-timing-function: cubic-bezier(0.33, 1, 0.68, 1); }
  20% { translate: 0 -8px; animation-timing-function: cubic-bezier(0.32, 0, 0.67, 0); }
  40% { translate: 0 0; animation-timing-function: cubic-bezier(0.33, 1, 0.68, 1); }
  47% { translate: 0 -1.5px; animation-timing-function: cubic-bezier(0.32, 0, 0.67, 0); }
  54%, 100% { translate: 0 0; }
`

// The turn starts on take-off and overshoots at contact, then settles.
const spin = keyframes`
  0% { rotate: 0deg; animation-timing-function: cubic-bezier(0.3, 0, 0.3, 1); }
  40% { rotate: calc(var(--roll) + 6deg); animation-timing-function: cubic-bezier(0.16, 1, 0.3, 1); }
  54%, 100% { rotate: var(--roll); }
`

const squash = keyframes`
  0%, 38% { scale: 1; }
  41% { scale: 1.1 0.88; }
  48% { scale: 0.97 1.03; }
  56%, 100% { scale: 1; }
`

// Reduced motion keeps a sense of progress without movement.
const pulse = keyframes`
  0%, 100% { opacity: 0.45; }
  30% { opacity: 1; }
`

export default function Loader() {
  return (
    <Box
      display="flex"
      alignItems="flex-end"
      gap="5px"
      h="24px"
      pb="3px"
      color="gray.400"
      aria-hidden
    >
      {SHAPES.map(({ d, roll: angle }, index) => (
        <Box
          key={d}
          as="svg"
          viewBox="0 0 16 16"
          boxSize="16px"
          overflow="visible"
          transformOrigin="center"
          animation={[hop, spin, squash]
            .map((track) => `${track} ${CYCLE} ${index * STAGGER_S}s infinite`)
            .join(', ')}
          sx={{
            '--roll': angle,
            '@media (prefers-reduced-motion: reduce)': {
              animation: `${pulse} ${CYCLE} ease-in-out ${index * STAGGER_S}s infinite`,
            },
          }}
        >
          <path
            d={d}
            fill="currentColor"
            stroke="currentColor"
            strokeWidth={CORNER_STROKE}
            strokeLinejoin="round"
          />
        </Box>
      ))}
    </Box>
  )
}
