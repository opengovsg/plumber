import { logger } from '../src/helpers/logger'

// Tests assert on log calls with observe-only spies, so the logger itself stays quiet.
logger.silent = true
