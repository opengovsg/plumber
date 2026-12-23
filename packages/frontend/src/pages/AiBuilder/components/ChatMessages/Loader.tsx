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

const CYCLE_MS = 3000
const STAGGER_MS = 180

const EASE_OUT = 'cubic-bezier(0.33, 1, 0.68, 1)'
const EASE_IN = 'cubic-bezier(0.32, 0, 0.67, 0)'
const SPIN_EASE = 'cubic-bezier(0.3, 0, 0.3, 1)'
const SETTLE_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'

type Point = [timeMs: number, value: string, easing?: string]

function toKeyframes(property: string, points: Point[]) {
  const frames = points
    .map(([time, value, easing]) => {
      const percent = ((time / CYCLE_MS) * 100).toFixed(2)
      const timing = easing ? ` animation-timing-function: ${easing};` : ''

      return `${percent}% { ${property}: ${value};${timing} }`
    })
    .join('\n')

  return keyframes`${frames}`
}

// One hop: equal rise and fall read as gravity, and a small rebound softens the landing.
function hopPoints(start: number): Point[] {
  return [
    [start, '0 0', EASE_OUT],
    [start + 300, '0 -8px', EASE_IN],
    [start + 600, '0 0', EASE_OUT],
    [start + 705, '0 -1.5px', EASE_IN],
    [start + 810, '0 0'],
  ]
}

function spinPoints(start: number, from: string, to: string): Point[] {
  const overshoot = to === '0deg' ? '-6deg' : `calc(${to} + 6deg)`

  return [
    [start, from, SPIN_EASE],
    [start + 600, overshoot, SETTLE_EASE],
    [start + 810, to],
  ]
}

function squashPoints(start: number): Point[] {
  return [
    [start + 570, '1'],
    [start + 615, '1.1 0.88'],
    [start + 720, '0.97 1.03'],
    [start + 840, '1'],
  ]
}

// The wave rolls forward from the first shape, then back from the last, so each shape returns to rest.
function buildTracks(index: number) {
  const forward = index * STAGGER_MS
  const backward = CYCLE_MS / 2 + (SHAPES.length - 1 - index) * STAGGER_MS

  return [
    toKeyframes('translate', [
      [0, '0 0'],
      ...hopPoints(forward),
      ...hopPoints(backward),
      [CYCLE_MS, '0 0'],
    ]),
    toKeyframes('rotate', [
      [0, '0deg'],
      ...spinPoints(forward, '0deg', 'var(--roll)'),
      ...spinPoints(backward, 'var(--roll)', '0deg'),
      [CYCLE_MS, '0deg'],
    ]),
    toKeyframes('scale', [
      [0, '1'],
      ...squashPoints(forward),
      ...squashPoints(backward),
      [CYCLE_MS, '1'],
    ]),
  ]
}

const SHAPE_TRACKS = SHAPES.map((_, index) => buildTracks(index))

// Shown where the roll can't run, or the user prefers less motion.
const pulse = keyframes`
  0%, 100% { opacity: 0.45; }
  30% { opacity: 1; }
`

const PULSE_CYCLE = '1.5s'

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
      {SHAPES.map(({ d, roll: angle }, index) => {
        const fadeAnimation = `${pulse} ${PULSE_CYCLE} ease-in-out ${(index * STAGGER_MS) / 1000}s infinite`

        return (
          <Box
            key={d}
            as="svg"
            viewBox="0 0 16 16"
            boxSize="16px"
            overflow="visible"
            transformOrigin="center"
            animation={SHAPE_TRACKS[index]
              .map((track) => `${track} ${CYCLE_MS}ms infinite`)
              .join(', ')}
            sx={{
              '--roll': angle,
              // Browsers before Chrome 104 can't run the roll, so they get the fade too.
              '@supports not (rotate: 0deg)': { animation: fadeAnimation },
              '@media (prefers-reduced-motion: reduce)': {
                animation: fadeAnimation,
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
        )
      })}
    </Box>
  )
}
