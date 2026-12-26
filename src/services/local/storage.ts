import Taro from '@tarojs/taro'
import { createDeviceStorage } from './storage-adapter'

export { STORAGE_KEY } from './storage-adapter'
export type { LocalStorage } from './storage-adapter'

export const deviceStorage = createDeviceStorage({
  getStorageInfoSync: () => Taro.getStorageInfoSync(),
  getStorageSync: key => Taro.getStorageSync(key),
  setStorageSync: (key, value) => Taro.setStorageSync(key, value),
})
