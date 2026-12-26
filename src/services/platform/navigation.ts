import Taro from '@tarojs/taro'

export interface NavigationMetrics {
  statusBarHeight: number
  navHeight: number
  navRight: number
}

/** Runtime values are device pixels, not design-grid dimensions. H5 has no
 * native WeChat capsule, so its custom heading uses its actual viewport. */
export function navigationMetrics(): NavigationMetrics {
  const isWeapp = Taro.getEnv() === Taro.ENV_TYPE.WEAPP
  if (!isWeapp) return { statusBarHeight: 0, navHeight: 44, navRight: 16 }
  try {
    const { statusBarHeight = 20, windowWidth } = Taro.getWindowInfo()
    const capsule = Taro.getMenuButtonBoundingClientRect()
    const valid = capsule.width > 0 && capsule.left > 0 && capsule.top >= statusBarHeight
    return {
      statusBarHeight,
      navHeight: valid ? capsule.height + 2 * (capsule.top - statusBarHeight) : 44,
      navRight: valid ? windowWidth - capsule.left + 8 : 100,
    }
  } catch {
    return { statusBarHeight: 20, navHeight: 44, navRight: 100 }
  }
}

export async function backToHome() {
  try {
    await Taro.navigateBack()
  } catch {
    await Taro.reLaunch({ url: '/pages/home/index' })
  }
}
