import Taro from '@tarojs/taro'
import { Network } from '../../network'
import { PollConflictError, type CreatePollInput, type DateAnswers, type DateNotes, type EditPollInput, type IdentityRepository, type LocalIdentity, type PollDetail, type PollListItem, type PollRepository, type WechatLoginResult, type WechatMergeResult } from '../../types/poll'

const GUEST_TOKEN_KEY = 'schedule-voter2.guest-token.v1'
const GUEST_TOKEN_PATTERN = /^[a-f0-9]{64}$/

let guestToken: string | undefined
let pendingGuest: Promise<string> | undefined

function rememberToken(token: string) {
  guestToken = token
  try { Taro.setStorageSync(GUEST_TOKEN_KEY, token) } catch { /* Keep the token in memory for this session. */ }
}

function extractMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const message = (payload as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
    if (Array.isArray(message) && message.length) return String(message[0])
  }
  return fallback
}

async function send(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>, token?: string) {
  try {
    return await Network.request({
      url,
      method,
      data,
      timeout: 20000,
      header: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
    })
  } catch {
    throw new Error('网络连接失败，请稍后重试')
  }
}

async function restoreOrCreateGuest(): Promise<string> {
  try {
    const stored = Taro.getStorageSync(GUEST_TOKEN_KEY)
    if (typeof stored === 'string' && GUEST_TOKEN_PATTERN.test(stored)) return stored
  } catch {
    // Use a session-only guest when local storage is unavailable.
  }
  const response = await send('POST', '/api/profile/guest', {})
  const payload = response.data as { status?: string; data?: { token?: unknown } } | undefined
  const token = payload?.data?.token
  if (response.statusCode !== 200 || payload?.status !== 'success' || typeof token !== 'string' || !GUEST_TOKEN_PATTERN.test(token)) {
    throw new Error('无法建立访客会话，请稍后重试')
  }
  rememberToken(token)
  return token
}

async function getGuestToken(): Promise<string> {
  if (guestToken) return guestToken
  if (!pendingGuest) {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    const restore = locks ? locks.request(GUEST_TOKEN_KEY, restoreOrCreateGuest) : restoreOrCreateGuest()
    pendingGuest = restore.then(token => { guestToken = token; return token }).finally(() => { pendingGuest = undefined })
  }
  return pendingGuest
}

function forgetGuest(token: string) {
  if (guestToken === token) guestToken = undefined
  try {
    if (Taro.getStorageSync(GUEST_TOKEN_KEY) === token) Taro.removeStorageSync(GUEST_TOKEN_KEY)
  } catch { /* The in-memory token has already been cleared. */ }
}

async function request<T>(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>): Promise<T> {
  let token = await getGuestToken()
  let response = await send(method, url, data, token)
  if (response.statusCode === 401 && url === '/api/profile') {
    forgetGuest(token)
    token = await getGuestToken()
    response = await send(method, url, data, token)
  }
  if (response.statusCode === 401) forgetGuest(token)

  const statusCode = response.statusCode
  const body: any = response.data
  if (statusCode === 409 || body?.code === 'CONFLICT') throw new PollConflictError()
  if (statusCode < 200 || statusCode >= 300 || body?.status !== 'success') {
    throw new Error(extractMessage(body, '请求失败，请稍后重试'))
  }
  return body.data as T
}

export async function downloadAvatar(path: string): Promise<string> {
  const header = { Authorization: `Bearer ${await getGuestToken()}` }
  if (Taro.getEnv() === Taro.ENV_TYPE.WEB) {
    const response = await Network.request<ArrayBuffer>({ url: path, header, responseType: 'arraybuffer' })
    if (response.statusCode !== 200) throw new Error('无法加载头像')
    return URL.createObjectURL(new Blob([response.data], { type: 'image/jpeg' }))
  }
  const result = await Network.downloadFile({ url: path, header, timeout: 15000 })
  if (result.statusCode !== 200 || !result.tempFilePath) throw new Error('无法加载头像')
  return result.tempFilePath
}

export function createRemoteRepository(): PollRepository & IdentityRepository {
  return {
    getProfile: () => request<LocalIdentity>('GET', '/api/profile'),
    rename: nickname => request<LocalIdentity>('POST', '/api/profile/rename', { nickname }),
    updateAvatar: image => request<{ avatarRevision: string | null }>('POST', '/api/profile/avatar', { image }),
    async linkWechat(code) {
      const result = await request<WechatLoginResult & { token?: string }>('POST', '/api/profile/wechat', { code })
      if (typeof result.token !== 'string' || !GUEST_TOKEN_PATTERN.test(result.token)) throw new Error('登录会话无效，请重试')
      rememberToken(result.token)
      return { status: 'linked', profile: result.profile, firstLogin: result.firstLogin === true, conflictCount: result.conflictCount }
    },
    resolveWechatMerge: preference => request<WechatMergeResult>('POST', '/api/profile/wechat/merge', { preference }),
    async logoutWechat() {
      const token = await getGuestToken()
      await request<null>('POST', '/api/profile/logout', {})
      forgetGuest(token)
    },
    list: () => request<PollListItem[]>('GET', '/api/polls'),
    findByCode: code => request<PollListItem | null>('GET', '/api/polls/by-code/' + encodeURIComponent(code)),
    join: code => request<PollListItem | null>('POST', '/api/polls/join', { code }),
    findById: id => request<PollListItem | null>('GET', '/api/polls/' + encodeURIComponent(id) + '/summary'),
    create: (input: CreatePollInput) => request<PollListItem>('POST', '/api/polls', { ...input }),
    getDetail: id => request<PollDetail | null>('GET', '/api/polls/' + encodeURIComponent(id)),
    saveAnswers: (id: string, answers: DateAnswers, notes: DateNotes = {}, expectedVersion?: string) =>
      request<PollDetail>('POST', '/api/polls/' + encodeURIComponent(id) + '/answers', { answers, notes, expectedVersion }),
    edit: (id: string, input: EditPollInput, expectedVersion?: string) =>
      request<PollDetail>('POST', '/api/polls/' + encodeURIComponent(id) + '/edit', { ...input, expectedVersion }),
  }
}
