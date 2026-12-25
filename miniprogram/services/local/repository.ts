import type { AnswerStatus, DateAnswers, DateNotes, IdentityRepository, LocalIdentity, PollDetail, PollListItem, PollRepository } from '../../types/poll'
import { DATE_NOTE_LIMIT } from '../../types/poll'
import { candidateRange, isDateKey } from '../../utils/calendar'
import { validateCreatePoll } from '../../utils/create'
import { summarizeDates } from '../../utils/results'
import { demoDetails } from '../mock/polls'
import type { LocalStorage } from './storage'

interface StoredMember {
  id: string
  nickname: string
  answers: DateAnswers
  notes: DateNotes
}
interface StoredPoll {
  id: string
  code: string
  title: string
  note: string
  ownerId: string
  isDemo: boolean
  candidateDates: string[]
  dateTags: Record<string, string>
  members: StoredMember[]
}
interface Snapshot {
  version: 1
  identity: LocalIdentity
  sequence: number
  polls: StoredPoll[]
}
const NICKNAME_LIMIT = 20
const statuses = ['free', 'tentative', 'busy']
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isText = (v: unknown, limit: number): v is string => typeof v === 'string' && v.length <= limit
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100
const unique = (v: string[]) => new Set(v).size === v.length
const validNickname = (v: unknown): v is string => isText(v, NICKNAME_LIMIT) && !!v.trim()
function validMap(v: unknown, dates: string[], check: (value: unknown) => boolean) {
  return isRecord(v) && Object.entries(v).every(([key, value]) => dates.includes(key) && check(value))
}
function validSnapshot(v: unknown): v is Snapshot {
  if (!isRecord(v) || v.version !== 1 || !isRecord(v.identity) || !isId(v.identity.id) || !validNickname(v.identity.nickname)
    || typeof v.sequence !== 'number' || !Number.isSafeInteger(v.sequence) || v.sequence < 0 || !Array.isArray(v.polls)) return false
  for (const p of v.polls) {
    if (!isRecord(p) || !isId(p.id) || typeof p.code !== 'string' || !/^\d{6}$/.test(p.code)
      || !isText(p.title, 32) || !p.title.trim() || !isText(p.note, 60) || !isId(p.ownerId) || typeof p.isDemo !== 'boolean'
      || !Array.isArray(p.candidateDates) || !p.candidateDates.length || !p.candidateDates.every((d: unknown) => typeof d === 'string' && isDateKey(d))
      || !unique(p.candidateDates) || !validMap(p.dateTags, p.candidateDates, x => typeof x === 'string') || !Array.isArray(p.members)) return false
    for (const m of p.members) {
      if (!isRecord(m) || !isId(m.id) || !validNickname(m.nickname)
        || !validMap(m.answers, p.candidateDates, x => typeof x === 'string' && statuses.includes(x))
        || !validMap(m.notes, p.candidateDates, x => isText(x, DATE_NOTE_LIMIT) && !!x.trim())) return false
    }
    if (!unique(p.members.map(m => m.id)) || !p.members.some(m => m.id === p.ownerId)) return false
  }
  return unique(v.polls.map(p => p.id)) && unique(v.polls.map(p => p.code))
}

function seed(): Snapshot {
  const identity = { id: 'guest-' + Date.now() + '-' + Math.random().toString(36).slice(2), nickname: '临时访客' }
  const polls: StoredPoll[] = demoDetails.map(p => {
    const members = p.members.map(m => ({ id: m.isMe ? identity.id : m.id, nickname: m.isMe ? identity.nickname : m.name, answers: { ...m.answers }, notes: { ...m.notes } }))
    const ownerId = p.createdByMe ? identity.id : members.find(m => m.nickname === p.creator)?.id ?? 'owner-' + p.code
    if (!members.some(m => m.id === ownerId)) {
      // The fictional creator in the fourth sample was not one of its
      // submitted participants; preserve the original member counts by
      // assigning the creator name to an existing fictional member.
      members[0].id = ownerId
      members[0].nickname = p.creator
    }
    return { id: p.id, code: p.code, title: p.title, note: p.note, ownerId, isDemo: true, candidateDates: [...p.candidateDates], dateTags: { ...p.dateTags }, members }
  })
  return { version: 1, identity, sequence: 0, polls }
}

function detail(p: StoredPoll, identity: LocalIdentity): PollDetail {
  const members = p.members.map(m => ({
    id: m.id, name: m.id === identity.id ? identity.nickname + '(我)' : m.nickname,
    isMe: m.id === identity.id, submitted: Object.keys(m.answers).length > 0, answers: { ...m.answers },
    ...(Object.keys(m.notes).length ? { notes: { ...m.notes } } : {}),
  }))
  const mine = members.find(m => m.isMe)
  const poll: PollDetail = {
    id: p.id, code: p.code, title: p.title, note: p.note, isDemo: p.isDemo,
    creator: p.ownerId === identity.id ? '我' : p.members.find(m => m.id === p.ownerId)!.nickname,
    createdByMe: p.ownerId === identity.id, memberCount: members.length, submittedCount: members.filter(m => m.submitted).length,
    myAnswerSubmitted: !!mine?.submitted, candidateDates: [...p.candidateDates], candidateLabel: candidateRange(p.candidateDates),
    dateTags: { ...p.dateTags }, members, allFreeDays: 0, previews: [],
  }
  const summaries = summarizeDates(poll)
  const rank = { free: 0, tentative: 1, busy: 2, unanswered: 3 }
  poll.allFreeDays = summaries.filter(d => d.status === 'free').length
  poll.previews = summaries.filter(d => d.status !== 'unanswered')
    .sort((a, b) => rank[a.status] - rank[b.status] || b.free - a.free || a.key.localeCompare(b.key)).slice(0, 3)
    .map(d => ({ dateLabel: Number(d.key.slice(5, 7)) + '/' + Number(d.key.slice(8, 10)), freeCount: d.free, totalCount: d.total, status: d.status as AnswerStatus }))
  return poll
}
function listItem(p: StoredPoll, identity: LocalIdentity): PollListItem {
  const { members: _members, dateTags: _tags, ...item } = detail(p, identity)
  return item
}
function memberFor(identity: LocalIdentity): StoredMember {
  return { id: identity.id, nickname: identity.nickname, answers: {}, notes: {} }
}

export function createLocalRepository(storage: LocalStorage): PollRepository & IdentityRepository {
  function load(): Snapshot {
    const value = storage.read()
    if (value === undefined) {
      const initial = seed()
      storage.write(copy(initial))
      return initial
    }
    if (!validSnapshot(value)) throw new Error('本地数据无法读取（可能损坏或版本不兼容），原数据已保留')
    return copy(value)
  }
  function commit(state: Snapshot) { storage.write(copy(state)) }
  function requirePoll(state: Snapshot, id: string) {
    const p = state.polls.find(item => item.id === id)
    if (!p) throw new Error('未找到统计表')
    return p
  }
  return {
    async getProfile() { return load().identity },
    async rename(nickname) {
      const name = nickname.trim()
      if (!validNickname(name)) throw new Error('昵称须为 1–20 个字符')
      const state = load()
      state.identity.nickname = name
      for (const p of state.polls) for (const m of p.members) if (m.id === state.identity.id) m.nickname = name
      commit(state)
      return { ...state.identity }
    },
    async list() {
      const s = load()
      return s.polls.filter(p => p.ownerId === s.identity.id || p.members.some(m => m.id === s.identity.id)).map(p => listItem(p, s.identity))
    },
    async findByCode(code) {
      const s = load(), p = s.polls.find(item => item.code === code)
      return p ? listItem(p, s.identity) : null
    },
    async join(code) {
      const s = load(), p = s.polls.find(item => item.code === code)
      if (!p) return null
      if (!p.members.some(m => m.id === s.identity.id)) {
        p.members.push(memberFor(s.identity))
        commit(s)
      }
      return listItem(p, s.identity)
    },
    async findById(id) {
      const s = load(), p = s.polls.find(item => item.id === id)
      return p ? listItem(p, s.identity) : null
    },
    async getDetail(id) {
      const s = load(), p = s.polls.find(item => item.id === id)
      return p ? detail(p, s.identity) : null
    },
    async create(input) {
      const error = validateCreatePoll(input)
      if (error) throw new Error(error)
      const s = load(), used = new Set(s.polls.map(p => p.code))
      const start = Math.floor(Math.random() * 900000)
      let code = ''
      for (let i = 0; i < 900000; i++) {
        const candidate = String(100000 + (start + i) % 900000)
        if (!used.has(candidate)) { code = candidate; break }
      }
      if (!code) throw new Error('暂时无法生成编号，请稍后再试')
      let id: string
      do { id = 'local-' + (++s.sequence) } while (s.polls.some(p => p.id === id))
      const p: StoredPoll = {
        id, code, title: input.title.trim(), note: input.note.trim(), ownerId: s.identity.id, isDemo: false,
        candidateDates: [...new Set(input.candidateDates)].sort(), dateTags: {}, members: [memberFor(s.identity)],
      }
      s.polls.unshift(p)
      commit(s)
      return listItem(p, s.identity)
    },
    async saveAnswers(id, answers, notes = {}) {
      const s = load(), p = requirePoll(s, id)
      const allowed = new Set(p.candidateDates), clean: DateAnswers = {}, cleanNotes: DateNotes = {}
      for (const [key, status] of Object.entries(answers)) {
        if (!allowed.has(key) || !statuses.includes(status)) throw new Error('日期或标注状态无效')
        clean[key] = status
      }
      for (const [key, note] of Object.entries(notes)) {
        if (!allowed.has(key) || typeof note !== 'string' || note.length > DATE_NOTE_LIMIT) throw new Error('日期或备注无效')
        if (note.trim()) cleanNotes[key] = note.trim()
      }
      const member = { ...memberFor(s.identity), answers: clean, notes: cleanNotes }
      const index = p.members.findIndex(m => m.id === s.identity.id)
      if (index >= 0) p.members[index] = member
      else p.members.push(member)
      commit(s)
      return detail(p, s.identity)
    },
    async edit(id, input) {
      const s = load(), p = requirePoll(s, id)
      if (p.ownerId !== s.identity.id) throw new Error('只有发起人可以编辑')
      if (!input.addedDates.every(isDateKey)) throw new Error('候选日期无效')
      const candidateDates = [...new Set([...p.candidateDates, ...input.addedDates])].sort()
      const error = validateCreatePoll({ ...input, candidateDates })
      if (error) throw new Error(error)
      p.title = input.title.trim(); p.note = input.note.trim(); p.candidateDates = candidateDates
      commit(s)
      return detail(p, s.identity)
    },
  }
}
