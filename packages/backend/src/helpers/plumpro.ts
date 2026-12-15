import { PLUMPRO_FEATURE_FLAG } from '@/config/flags'
import { getLdFlagValue } from '@/helpers/launch-darkly'

export const isPlumPro = async (userEmail: string): Promise<boolean> =>
  (await getLdFlagValue<boolean>(PLUMPRO_FEATURE_FLAG, userEmail, false)) ===
  true
