import Taro from '@tarojs/taro'
import { createDeviceStorage, LocalWriteUnavailableError, STORAGE_KEY } from './storage-adapter'

export { STORAGE_KEY } from './storage-adapter'
export type { LocalStorage } from './storage-adapter'

// Browser tabs share a single snapshot. Lock all read/modify/write operations,
// including the first seed, across the same origin.
async function withWriteLock<T>(operation: () => T): Promise<T> {
  if (Taro.getEnv() !== Taro.ENV_TYPE.WEB || typeof document === 'undefined') return operation()
  if (!navigator.locks) throw new LocalWriteUnavailableError('当前预览无法安全保存。请在支持 Web Locks 的浏览器中直接打开 HTTPS 预览。')
  return navigator.locks.request(STORAGE_KEY, operation)
}

export const deviceStorage = createDeviceStorage({
  getStorageInfoSync: () => Taro.getStorageInfoSync(),
  getStorageSync: key => Taro.getStorageSync(key),
  setStorageSync: (key, value) => Taro.setStorageSync(key, value),
}, withWriteLock)
