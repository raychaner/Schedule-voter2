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

export async function disableNativeLeaveAlert() {
  if (Taro.getEnv() !== Taro.ENV_TYPE.WEAPP || typeof Taro.disableAlertBeforeUnload !== 'function') return
  // Wait for either the native callback or Taro's Promise. Some preview
  // bridges expose this optional API without ever settling the request.
  await new Promise<void>(resolve => {
    const timer = setTimeout(finish, 500)
    function finish() {
      clearTimeout(timer)
      resolve()
    }
    try {
      const completion: unknown = Taro.disableAlertBeforeUnload({ complete: finish })
      if (completion != null) void Promise.resolve(completion).then(finish, finish)
    } catch {
      finish()
    }
  })
}

export async function backToHome() {
  const home = 'pages/home/index'
  // After a hash deep link or reLaunch, the H5 page stack and browser
  // history can disagree. The custom back button always targets home.
  if (Taro.getEnv() === Taro.ENV_TYPE.WEB) {
    await Taro.reLaunch({ url: '/' + home })
    return
  }
  const pages = Taro.getCurrentPages()
  const homeIndex = pages.slice(0, -1).map(page => page.route?.replace(/^\//, '')).lastIndexOf(home)
  if (homeIndex >= 0) {
    try {
      await Taro.navigateBack({ delta: pages.length - 1 - homeIndex })
      return
    } catch { /* Reopen home if the previous page is no longer available. */ }
  }
  await Taro.reLaunch({ url: '/' + home })
}
