import Taro from '@tarojs/taro'

export function requireWechatPrivacy(): Promise<void> {
  if (typeof Taro.requirePrivacyAuthorize !== 'function') return Promise.reject(new Error('请更新微信后再试，仍可使用游客模式'))
  return new Promise((resolve, reject) => {
    Taro.requirePrivacyAuthorize({
      success: () => resolve(),
      fail: () => reject(new Error('未能完成隐私授权，仍可使用游客模式')),
    })
  })
}

export function openWechatPrivacy(): Promise<void> {
  if (typeof Taro.openPrivacyContract !== 'function') return Promise.reject(new Error('暂无法打开微信隐私指引'))
  return new Promise((resolve, reject) => {
    Taro.openPrivacyContract({ success: () => resolve(), fail: reject })
  })
}
