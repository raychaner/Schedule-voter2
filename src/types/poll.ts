export type Availability = 'free' | 'tentative' | 'busy' | null
export type AnswerStatus = Exclude<Availability, null>
export type DateAnswers = Record<string, AnswerStatus>
export type DateNotes = Record<string, string>
export const DATE_NOTE_LIMIT = 60

export class PollConflictError extends Error {}
export class SessionExpiredError extends Error {
  constructor() { super('会话已失效，请重新确认身份后再操作') }
}

export interface MemberAvatar { memberId: string; revision: string }

export interface PollMember {
  id: string
  name: string
  /** Read-model flag; production identity must be resolved server-side. */
  isMe: boolean
  submitted: boolean
  answers: DateAnswers
  notes?: DateNotes
  avatarRevision?: string
}

export interface PollPreview {
  dateKey: string
  dateLabel: string
  freeCount: number
  totalCount: number
  status: 'free' | 'tentative' | 'busy'
}

/** Home read model. Production summaries must be calculated from actual answers. */
export interface PollListItem {
  id: string
  code: string
  title: string
  creator: string
  creatorAvatar?: MemberAvatar
  createdByMe: boolean
  submittedCount: number
  memberCount: number
  myAnswerSubmitted: boolean
  allFreeDays: number
  previews: PollPreview[]
  candidateLabel?: string
  /** Present for locally stored polls. */
  candidateDates?: string[]
  note?: string
  isDemo?: boolean
}

export interface CreatePollInput {
  requestId?: string
  title: string
  note?: string
  candidateDates: string[]
}

export interface PollDetail extends PollListItem {
  /** Baselines returned by the repository for conditional writes. */
  answerVersion?: string
  editVersion?: string
  note: string
  candidateDates: string[]
  members: PollMember[]
  dateTags: Record<string, string>
}

export interface EditPollInput {
  title: string
  note?: string
  addedDates: string[]
}

export interface PollOpening extends PollListItem {
  /** Opaque, one-time reference to the detail returned by the write. */
  openingKey?: string
}

export interface PollRepository {
  list(): Promise<PollListItem[]>
  joinDetail(code: string): Promise<PollDetail | null>
  findByCode(code: string): Promise<PollListItem | null>
  join(code: string): Promise<PollOpening | null>
  findById(id: string): Promise<PollListItem | null>
  create(input: CreatePollInput): Promise<PollOpening>
  takeOpeningDetail?(id: string, key: string): PollDetail | undefined
  discardOpeningDetail?(key: string): void
  getDetail(id: string): Promise<PollDetail | null>
  saveAnswers(id: string, answers: DateAnswers, notes: DateNotes | undefined, expectedVersion: string | undefined): Promise<PollDetail>
  edit(id: string, input: EditPollInput, expectedVersion: string | undefined): Promise<PollDetail>
}

export interface LocalIdentity { id: string; nickname: string; wechatLinked?: boolean; avatarRevision?: string }
export interface HomeSnapshot { profile: LocalIdentity; polls: PollListItem[] }
export interface HomeRepository {
  onSessionExpired?(listener: () => void): () => void
  getCachedHome?(): HomeSnapshot | undefined
  getHome(onSessionExpired?: () => void): Promise<HomeSnapshot>
}
export type WechatMergePreference = 'latest' | 'guest' | 'wechat'
export type WechatLoginResult = { status: 'linked'; profile: LocalIdentity; firstLogin: boolean; conflictCount: number }
export type WechatMergeResult = { status: 'resolved' | 'stale' | 'unavailable' }
export interface IdentityRepository {
  getProfile(): Promise<LocalIdentity>
  rename(nickname: string): Promise<LocalIdentity>
  linkWechat?(code: string): Promise<WechatLoginResult>
  resolveWechatMerge?(preference: WechatMergePreference): Promise<WechatMergeResult>
  logoutWechat?(): Promise<void>
  updateAvatar?(image: string | null): Promise<{ avatarRevision: string | null }>
}
