import Taro from '@tarojs/taro'
import { Network } from '../../network'
import { PollConflictError, type CreatePollInput, type DateAnswers, type DateNotes, type EditPollInput, type IdentityRepository, type LocalIdentity, type PollDetail, type PollListItem, type PollRepository } from '../../types/poll'

const GUEST_ID_KEY = 'schedule-voter2.guest-id.v1'
const GUEST_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/

let memoryGuestId: string | null = null

export function getRemoteGuestId(): string {
  if (memoryGuestId && GUEST_ID_PATTERN.test(memoryGuestId)) return memoryGuestId
  try {
    const stored = Taro.getStorageSync(GUEST_ID_KEY)
    if (typeof stored === 'string' && GUEST_ID_PATTERN.test(stored)) {
      memoryGuestId = stored
      return stored
    }
  } catch {
    // Storage unavailable: fall back to an in-memory guest identity for this session.
  }
  const bytes = new Uint8Array(16)
  const webCrypto = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: Crypto }).crypto : undefined
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') webCrypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  const next = 'guest-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  memoryGuestId = next
  try {
    Taro.setStorageSync(GUEST_ID_KEY, next)
  } catch {
    // Keep the in-memory identity even if persistence is blocked.
  }
  return next
}

function extractMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const message = (payload as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
    if (Array.isArray(message) && message.length) return String(message[0])
  }
  return fallback
}

async function request<T>(method: 'GET' | 'POST', url: string, data?: Record<string, unknown>): Promise<T> {
  let response
  try {
    response = await Network.request({
      url,
      method,
      data,
      timeout: 20000,
      header: {
        'x-guest-id': getRemoteGuestId(),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
    })
  } catch (error) {
    console.error('[remote-repository] network error', method, url, error)
    throw new Error('网络连接失败，请稍后重试')
  }

  const statusCode = response.statusCode
  const body: any = response.data
  if (statusCode === 409 || body?.code === 'CONFLICT') throw new PollConflictError()
  if (statusCode < 200 || statusCode >= 300 || body?.status !== 'success') {
    console.error('[remote-repository] request failed', method, url, statusCode, body?.message ?? '')
    throw new Error(extractMessage(body, '请求失败，请稍后重试'))
  }
  return body.data as T
}

export function createRemoteRepository(): PollRepository & IdentityRepository {
  return {
    getProfile: () => request<LocalIdentity>('GET', '/api/profile'),
    rename: nickname => request<LocalIdentity>('POST', '/api/profile/rename', { nickname }),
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
