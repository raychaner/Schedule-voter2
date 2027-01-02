import Taro from '@tarojs/taro'
import { Network } from '../../network'
import { PollConflictError, SessionExpiredError, type CreatePollInput, type DateAnswers, type DateNotes, type EditPollInput, type HomeRepository, type HomeSnapshot, type IdentityRepository, type LocalIdentity, type PollDetail, type PollListItem, type PollOpening, type PollRepository, type WechatLoginResult, type WechatMergeResult } from '../../types/poll'

const LEGACY_KEY = 'schedule-voter2.guest-token.v1'
// Relative H5 requests use the browser's origin-scoped storage.
const homeScope = (typeof PROJECT_DOMAIN === 'string' ? PROJECT_DOMAIN : '').replace(/\/+$/, '')
const GUEST_TOKEN_KEY = 'schedule-voter2.session.v2:' + encodeURIComponent(homeScope)
const GUEST_TOKEN_PATTERN = /^[a-f0-9]{64}$/

let guestToken: string | undefined
let pendingGuest: Promise<string> | undefined
let expired = false
let profileAvatarRevision: string | undefined
const OPENING_TTL_MS = 15_000
let nextOpeningKey = 0
let opening: { key: string; token: string; detail: PollDetail; until: number; timer: ReturnType<typeof setTimeout> } | undefined
const expirationListeners = new Set<() => void>()
type StoredSession = { token: string; home?: HomeSnapshot; homeScope: string }

function asSession(value: unknown): StoredSession | undefined {
  if (!value || typeof value !== 'object') return
  const session = value as Partial<StoredSession>
  if (typeof session.homeScope !== 'string' || session.homeScope.replace(/\/+$/, '') !== homeScope ||
    typeof session.token !== 'string' || !GUEST_TOKEN_PATTERN.test(session.token)) return
  return { token: session.token, homeScope, home: session.home }
}

function readStoredSession(): StoredSession | undefined {
  try {
    const current = Taro.getStorageSync(GUEST_TOKEN_KEY)
    if (current) return asSession(current)
    const legacy: unknown = Taro.getStorageSync(LEGACY_KEY)
    // Bare v1 tokens have no provenance. Only a build explicitly pinned to
    // their original HTTPS backend may import them. Leave other domains intact.
    const session = typeof legacy === 'string' && GUEST_TOKEN_PATTERN.test(legacy)
      && typeof LEGACY_SESSION_ORIGIN === 'string' && homeScope.startsWith('https://')
      && LEGACY_SESSION_ORIGIN === homeScope ? { token: legacy, homeScope } : asSession(legacy)
    if (!session) return
    try {
      Taro.setStorageSync(GUEST_TOKEN_KEY, session)
      Taro.removeStorageSync(LEGACY_KEY)
    } catch { /* A failed copy must not delete the original. */ }
    return session
  } catch { /* The session can continue in memory if storage is unavailable. */ }
}

function getCachedHome(): HomeSnapshot | undefined {
  const session = readStoredSession()
  if (expired || !session || (guestToken && guestToken !== session.token)) return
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
  const changed = !!guestToken && token !== guestToken
  guestToken = token
  if (changed) clearSessionResources()
  try { Taro.setStorageSync(GUEST_TOKEN_KEY, { token, homeScope }) } catch { /* Keep the token in memory for this session. */ }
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
  if (!expired && stored) {
    profileAvatarRevision = stored.home?.profile?.avatarRevision
    return stored.token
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
  if (guestToken !== token) return
  guestToken = undefined
  clearSessionResources()
  try {
    if (readStoredSession()?.token === token) Taro.removeStorageSync(GUEST_TOKEN_KEY)
  } catch { /* The in-memory token has already been cleared. */ }
}

function checkSession(token: string, status: number) {
  // An old response must never invalidate or populate a newer session.
  if (token !== guestToken) throw new SessionExpiredError()
  if (status !== 401) return
  expired = true
  forgetGuest(token)
  for (const listener of expirationListeners) listener()
}

async function requestWithSession<T>(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>, onSessionExpired?: () => void) {
  const profileRead = method === 'GET' && (url === '/api/profile' || url === '/api/profile/home')
  if (expired && !profileRead) throw new SessionExpiredError()
  let token = await getGuestToken()
  let response = await send(method, url, data, token)
  checkSession(token, response.statusCode)
  if (response.statusCode === 401 && profileRead) {
    onSessionExpired?.()
    token = await getGuestToken()
    response = await send(method, url, data, token)
    checkSession(token, response.statusCode)
  }
  if (response.statusCode === 401) throw new SessionExpiredError()

  const statusCode = response.statusCode
  const body: any = response.data
  if (statusCode === 409 || body?.code === 'CONFLICT') throw new PollConflictError()
  if (statusCode < 200 || statusCode >= 300 || body?.status !== 'success') {
    throw new Error(extractMessage(body, '请求失败，请稍后重试'))
  }
  if (profileRead) expired = false
  return { data: body.data as T, token }
}

async function request<T>(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>): Promise<T> {
  return (await requestWithSession<T>(method, url, data)).data
}

function prepareOpening(poll: PollListItem, token: string): PollOpening {
  const detail = poll as Partial<PollDetail>
  // Older servers include candidate dates in some summaries but omit the
  // members, date tags and versions needed by the results page.
  if (token !== guestToken || typeof detail.id !== 'string' || !Array.isArray(detail.candidateDates) ||
    !Array.isArray(detail.members) || !detail.dateTags || typeof detail.dateTags !== 'object' ||
    typeof detail.answerVersion !== 'string' || (detail.createdByMe && typeof detail.editVersion !== 'string')) return poll
  const now = Date.now()
  const key = `${now.toString(36)}-${++nextOpeningKey}-${Math.random().toString(36).slice(2)}`
  discardOpeningDetail(opening?.key)
  const timer = setTimeout(() => discardOpeningDetail(key), OPENING_TTL_MS)
  opening = { key, token, detail: poll as PollDetail, until: now + OPENING_TTL_MS, timer }
  return { ...poll, openingKey: key }
}

function takeOpeningDetail(id: string, key: string): PollDetail | undefined {
  if (opening?.key !== key) return
  const entry = opening
  discardOpeningDetail(key)
  if (!expired && entry.token === guestToken && entry.detail.id === id && Date.now() < entry.until) return entry.detail
}

function discardOpeningDetail(key?: string) {
  if (!opening || opening.key !== key) return
  clearTimeout(opening.timer)
  opening = undefined
}

export async function downloadAvatar(path: string): Promise<string> {
  if (expired) throw new SessionExpiredError()
  const token = await getGuestToken()
  const header = { Authorization: `Bearer ${token}` }
  if (Taro.getEnv() === Taro.ENV_TYPE.WEB) {
    const response = await Network.request<ArrayBuffer>({ url: path, header, responseType: 'arraybuffer' })
    checkSession(token, response.statusCode)
    if (response.statusCode !== 200) throw new Error('无法加载头像')
    return URL.createObjectURL(new Blob([response.data], { type: 'image/jpeg' }))
  }
  const result = await Network.downloadFile({ url: path, header, timeout: 15000 })
  checkSession(token, result.statusCode)
  if (result.statusCode !== 200 || !result.tempFilePath) throw new Error('无法加载头像')
  return result.tempFilePath
}

type AvatarListener = (source?: string) => void
type AvatarEntry = { source?: string; listeners: Set<AvatarListener> }
const AVATAR_CACHE_LIMIT = 48
const avatars = new Map<string, AvatarEntry>()

function releaseAvatar(source?: string) {
  if (source?.startsWith('blob:')) URL.revokeObjectURL(source)
}

function removeAvatar(path: string, entry: AvatarEntry) {
  if (avatars.get(path) !== entry) return
  avatars.delete(path)
  releaseAvatar(entry.source)
  for (const listener of entry.listeners) listener()
  entry.listeners.clear()
}

function trimAvatars() {
  // Mounted images keep their source until they unmount. Older unused files
  // are dropped when the session cache reaches its limit.
  for (const [path, entry] of avatars) {
    if (avatars.size <= AVATAR_CACHE_LIMIT) break
    if (!entry.listeners.size) removeAvatar(path, entry)
  }
}

function clearSessionResources() {
  discardOpeningDetail(opening?.key)
  profileAvatarRevision = undefined
  for (const [path, entry] of avatars) removeAvatar(path, entry)
}

function invalidateProfileAvatars() {
  const revisions = new Set<string>()
  if (profileAvatarRevision) revisions.add(encodeURIComponent(profileAvatarRevision))
  for (const path of avatars.keys()) {
    if (path.startsWith('/api/profile/avatar?v=')) revisions.add(path.split('?v=')[1])
  }
  for (const [path, entry] of avatars) {
    if (revisions.has(path.split('?v=')[1])) removeAvatar(path, entry)
  }
}

export function watchAvatar(path: string, listener: AvatarListener): () => void {
  if (expired) return () => {}
  const entry = avatars.get(path) ?? { listeners: new Set<AvatarListener>() }
  if (avatars.has(path)) {
    avatars.delete(path) // Move the reused entry to the newest position.
  } else {
    void downloadAvatar(path).then(source => {
      if (avatars.get(path) !== entry) { releaseAvatar(source); return }
      entry.source = source
      for (const notify of entry.listeners) notify(source)
    }, () => removeAvatar(path, entry))
  }
  avatars.set(path, entry)
  entry.listeners.add(listener)
  if (entry.source) listener(entry.source)
  trimAvatars()
  return () => {
    entry.listeners.delete(listener)
    trimAvatars()
  }
}

export function forgetAvatar(path: string, source: string) {
  const entry = avatars.get(path)
  if (entry?.source === source) removeAvatar(path, entry)
}

export function getCachedAvatar(path: string): string | undefined {
  return avatars.get(path)?.source
}

export function createRemoteRepository(): PollRepository & IdentityRepository & HomeRepository {
  let homeRequest = 0
  return {
    onSessionExpired(listener) {
      expirationListeners.add(listener)
      return () => { expirationListeners.delete(listener) }
    },
    getCachedHome,
    async getHome(onSessionExpired) {
      const current = ++homeRequest
      const { data, token } = await requestWithSession<HomeSnapshot>('GET', '/api/profile/home', undefined, () => {
        if (current === homeRequest) onSessionExpired?.()
      })
      if (current === homeRequest && token === guestToken) {
        profileAvatarRevision = data.profile.avatarRevision
        cacheHome(token, data)
      }
      return data
    },
    async getProfile() {
      const { data, token } = await requestWithSession<LocalIdentity>('GET', '/api/profile')
      if (token === guestToken) profileAvatarRevision = data.avatarRevision
      return data
    },
    rename: nickname => request<LocalIdentity>('POST', '/api/profile/rename', { nickname }),
    async updateAvatar(image) {
      const { data, token } = await requestWithSession<{ avatarRevision: string | null }>('POST', '/api/profile/avatar', { image })
      if (token === guestToken) {
        invalidateProfileAvatars()
        profileAvatarRevision = data.avatarRevision ?? undefined
        discardOpeningDetail(opening?.key)
      }
      return data
    },
    async linkWechat(code) {
      const { data: result, token } = await requestWithSession<WechatLoginResult & { token?: string }>('POST', '/api/profile/wechat', { code })
      if (token !== guestToken) throw new SessionExpiredError()
      if (result?.status !== 'linked' || result.profile?.wechatLinked !== true) throw new Error('微信身份验证未完成，请重试')
      if (typeof result.token !== 'string' || !GUEST_TOKEN_PATTERN.test(result.token)) throw new Error('登录会话无效，请重试')
      rememberToken(result.token)
      profileAvatarRevision = result.profile.avatarRevision
      return { status: 'linked', profile: result.profile, firstLogin: result.firstLogin === true, conflictCount: result.conflictCount }
    },
    resolveWechatMerge: preference => request<WechatMergeResult>('POST', '/api/profile/wechat/merge', { preference }),
    async logoutWechat() {
      const { token } = await requestWithSession<null>('POST', '/api/profile/logout', {})
      forgetGuest(token)
    },
    list: () => request<PollListItem[]>('GET', '/api/polls'),
    findByCode: code => request<PollListItem | null>('GET', '/api/polls/by-code/' + encodeURIComponent(code)),
    async join(code) {
      const { data, token } = await requestWithSession<PollListItem | null>('POST', '/api/polls/join', { code })
      return data && prepareOpening(data, token)
    },
    joinDetail: code => request<PollDetail | null>('POST', '/api/polls/join-detail', { code }),
    findById: id => request<PollListItem | null>('GET', '/api/polls/' + encodeURIComponent(id) + '/summary'),
    async create(input: CreatePollInput) {
      const { data, token } = await requestWithSession<PollListItem>('POST', '/api/polls', { ...input })
      return prepareOpening(data, token)
    },
    takeOpeningDetail,
    discardOpeningDetail,
    getDetail: id => request<PollDetail | null>('GET', '/api/polls/' + encodeURIComponent(id)),
    saveAnswers: (id: string, answers: DateAnswers, notes: DateNotes | undefined, expectedVersion?: string) =>
      request<PollDetail>('POST', '/api/polls/' + encodeURIComponent(id) + '/answers', { answers, notes, expectedVersion }),
    edit: (id: string, input: EditPollInput, expectedVersion?: string) =>
      request<PollDetail>('POST', '/api/polls/' + encodeURIComponent(id) + '/edit', { ...input, expectedVersion }),
  }
}
