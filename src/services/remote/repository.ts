import Taro from '@tarojs/taro'
import { Network } from '../../network'
import { PollConflictError, type CreatePollInput, type DateAnswers, type DateNotes, type EditPollInput, type HomeRepository, type HomeSnapshot, type IdentityRepository, type LocalIdentity, type PollDetail, type PollListItem, type PollRepository, type WechatLoginResult, type WechatMergeResult } from '../../types/poll'

const GUEST_TOKEN_KEY = 'schedule-voter2.guest-token.v1'
const GUEST_TOKEN_PATTERN = /^[a-f0-9]{64}$/

let guestToken: string | undefined
let pendingGuest: Promise<string> | undefined
const homeScope = typeof PROJECT_DOMAIN === 'undefined' ? '' : PROJECT_DOMAIN
type StoredSession = { token: string; home?: HomeSnapshot; homeScope?: string }

function readStoredSession(): StoredSession | undefined {
  try {
    const stored: unknown = Taro.getStorageSync(GUEST_TOKEN_KEY)
    if (typeof stored === 'string') return GUEST_TOKEN_PATTERN.test(stored) ? { token: stored } : undefined
    if (!stored || typeof stored !== 'object' || !('token' in stored)) return undefined
    if (typeof stored.token === 'string' && GUEST_TOKEN_PATTERN.test(stored.token)) return stored as StoredSession
  } catch { /* The session can continue in memory if storage is unavailable. */ }
}

function getCachedHome(): HomeSnapshot | undefined {
  const session = readStoredSession()
  if (!session || session.homeScope !== homeScope || (guestToken && guestToken !== session.token)) return
  const home = session.home
  if (typeof home?.profile?.nickname === 'string' && Array.isArray(home.polls)
    && home.polls.every(poll => typeof poll?.title === 'string' && typeof poll.creator === 'string' && Array.isArray(poll.previews))) return home
}

function cacheHome(token: string, home: HomeSnapshot) {
  if (token !== guestToken || token !== readStoredSession()?.token) return
  const polls = home.polls.map(({ note: _note, candidateDates: _dates, ...summary }) => summary)
  try { Taro.setStorageSync(GUEST_TOKEN_KEY, { token, homeScope, home: { profile: home.profile, polls } }) }
  catch { /* Refresh still succeeds if the device cannot save its cache. */ }
}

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
  const stored = readStoredSession()
  if (stored) return stored.token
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
    if (readStoredSession()?.token === token) Taro.removeStorageSync(GUEST_TOKEN_KEY)
  } catch { /* The in-memory token has already been cleared. */ }
}

async function requestWithSession<T>(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>, onSessionExpired?: () => void) {
  let token = await getGuestToken()
  let response = await send(method, url, data, token)
  if (response.statusCode === 401 && (url === '/api/profile' || url === '/api/profile/home')) {
    forgetGuest(token)
    onSessionExpired?.()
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
  return { data: body.data as T, token }
}

async function request<T>(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>): Promise<T> {
  return (await requestWithSession<T>(method, url, data)).data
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

export function createRemoteRepository(): PollRepository & IdentityRepository & HomeRepository {
  let homeRequest = 0
  return {
    getCachedHome,
    async getHome(onSessionExpired) {
      const current = ++homeRequest
      const { data, token } = await requestWithSession<HomeSnapshot>('GET', '/api/profile/home', undefined, () => {
        if (current === homeRequest) onSessionExpired?.()
      })
      if (current === homeRequest) cacheHome(token, data)
      return data
    },
    getProfile: () => request<LocalIdentity>('GET', '/api/profile'),
    rename: nickname => request<LocalIdentity>('POST', '/api/profile/rename', { nickname }),
    updateAvatar: image => request<{ avatarRevision: string | null }>('POST', '/api/profile/avatar', { image }),
    async linkWechat(code) {
      const result = await request<WechatLoginResult & { token?: string }>('POST', '/api/profile/wechat', { code })
      if (result?.status !== 'linked' || result.profile?.wechatLinked !== true) throw new Error('微信身份验证未完成，请重试')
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
    joinDetail: code => request<PollDetail | null>('POST', '/api/polls/join-detail', { code }),
    findById: id => request<PollListItem | null>('GET', '/api/polls/' + encodeURIComponent(id) + '/summary'),
    create: (input: CreatePollInput) => request<PollListItem>('POST', '/api/polls', { ...input }),
    getDetail: id => request<PollDetail | null>('GET', '/api/polls/' + encodeURIComponent(id)),
    saveAnswers: (id: string, answers: DateAnswers, notes: DateNotes | undefined, expectedVersion?: string) =>
      request<PollDetail>('POST', '/api/polls/' + encodeURIComponent(id) + '/answers', { answers, notes, expectedVersion }),
    edit: (id: string, input: EditPollInput, expectedVersion?: string) =>
      request<PollDetail>('POST', '/api/polls/' + encodeURIComponent(id) + '/edit', { ...input, expectedVersion }),
  }
}
