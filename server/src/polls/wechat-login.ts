import { BadRequestException, ServiceUnavailableException } from '@nestjs/common'
import { hasPlatformEnv, loadPlatformEnv, WECHAT_ENV_KEYS } from '../platform-env'

export async function exchangeWechatCode(code: unknown): Promise<string> {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(code)) {
    throw new BadRequestException('微信登录凭证无效，请重试')
  }
  if (!hasPlatformEnv(WECHAT_ENV_KEYS)) await loadPlatformEnv(WECHAT_ENV_KEYS)
  const appId = process.env.WECHAT_APP_ID
  const secret = process.env.WECHAT_APP_SECRET
  if (!appId || !secret) throw new ServiceUnavailableException('微信登录暂不可用，仍可继续使用游客模式')

  const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.search = new URLSearchParams({ appid: appId, secret, js_code: code, grant_type: 'authorization_code' }).toString()
  let result: { openid?: unknown; errcode?: number }
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error('WeChat login request failed')
    result = await response.json()
  } catch {
    throw new ServiceUnavailableException('微信登录暂不可用，请稍后重试')
  }
  if (result?.errcode === 40029 || result?.errcode === 40163) {
    throw new BadRequestException('微信登录凭证已失效，请重试')
  }
  if (result?.errcode || typeof result?.openid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(result.openid)) {
    throw new ServiceUnavailableException('微信登录暂不可用，请稍后重试')
  }
  return result.openid
}
