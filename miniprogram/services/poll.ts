import type { PollRepository } from '../types/poll'
import { createLocalRepository } from './local/repository'
import { deviceStorage } from './local/storage'

// Local-only stage. No requests or production database connection.
export const dataMode = 'local-demo' as const
const local = createLocalRepository(deviceStorage)
export const polls: PollRepository = local
export const identity = { getProfile: local.getProfile, rename: local.rename }

export function isValidJoinCode(value: string): boolean {
  return /^\d{6}$/.test(value)
}
