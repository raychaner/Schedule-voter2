import Taro from '@tarojs/taro'
import type { HomeRepository, IdentityRepository, PollRepository } from '../types/poll'
import { createLocalRepository } from './local/repository'
import { deviceStorage } from './local/storage'
import { createRemoteRepository } from './remote/repository'

// Actual builds default to remote in config; uncompiled Node tests use local-demo.
const configuredMode = typeof TARO_APP_DATA_MODE !== 'undefined' && TARO_APP_DATA_MODE === 'remote' ? 'remote' : 'local-demo'
function isWechatDemoForbidden(): boolean {
  if (Taro.getEnv() !== Taro.ENV_TYPE.WEAPP) return false
  try {
    const version = Taro.getAccountInfoSync().miniProgram.envVersion
    return version !== 'develop' && version !== 'trial'
  } catch { return true }
}
// Never initialize or expose the local demo repository in a published WeChat app.
export const releaseDemoBlocked = configuredMode === 'local-demo' && isWechatDemoForbidden()
export const dataMode: 'local-demo' | 'remote' = releaseDemoBlocked ? 'remote' : configuredMode

const repository: PollRepository & IdentityRepository & HomeRepository = dataMode === 'remote'
  ? createRemoteRepository()
  : createLocalRepository(deviceStorage)

export const polls: PollRepository = repository
export const home: HomeRepository = {
  onSessionExpired: repository.onSessionExpired,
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
