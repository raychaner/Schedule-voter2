import Taro from '@tarojs/taro'
import { createDeviceStorage, STORAGE_KEY } from './storage-adapter'

export { STORAGE_KEY } from './storage-adapter'
export type { LocalStorage } from './storage-adapter'

// Browser tabs share a single snapshot. Lock all read/modify/write operations,
// including the first seed, across the same origin.
async function withWriteLock<T>(operation: () => T): Promise<T> {
  if (Taro.getEnv() !== Taro.ENV_TYPE.WEB || typeof document === 'undefined') return operation()
  if (!navigator.locks) throw new Error('当前预览环境无法安全保存，请用支持 Web Locks 的浏览器打开')
  return navigator.locks.request(STORAGE_KEY, operation)
}

export const deviceStorage = createDeviceStorage({
  getStorageInfoSync: () => Taro.getStorageInfoSync(),
  getStorageSync: key => Taro.getStorageSync(key),
  setStorageSync: (key, value) => Taro.setStorageSync(key, value),
}, withWriteLock)
