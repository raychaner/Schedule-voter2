import type { HomeRepository, IdentityRepository, PollRepository } from '../types/poll'
import { createLocalRepository } from './local/repository'
import { deviceStorage } from './local/storage'
import { createRemoteRepository } from './remote/repository'

// Defaults to local-demo unless TARO_APP_DATA_MODE=remote is injected at build time.
export const dataMode: 'local-demo' | 'remote' =
  typeof TARO_APP_DATA_MODE !== 'undefined' && TARO_APP_DATA_MODE === 'remote' ? 'remote' : 'local-demo'

const repository: PollRepository & IdentityRepository & HomeRepository = dataMode === 'remote'
  ? createRemoteRepository()
  : createLocalRepository(deviceStorage)

export const polls: PollRepository = repository
export const home: HomeRepository = {
  getCachedHome: repository.getCachedHome,
  getHome: repository.getHome,
}
export const identity = {
  getProfile: repository.getProfile,
  rename: repository.rename,
  linkWechat: repository.linkWechat,
  resolveWechatMerge: repository.resolveWechatMerge,
  logoutWechat: repository.logoutWechat,
  updateAvatar: repository.updateAvatar,
}

export function isValidJoinCode(value: string): boolean {
  return /^\d{6}$/.test(value)
}
