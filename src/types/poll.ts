export type Availability = 'free' | 'tentative' | 'busy' | null
export type AnswerStatus = Exclude<Availability, null>
export type DateAnswers = Record<string, AnswerStatus>
export type DateNotes = Record<string, string>
export const DATE_NOTE_LIMIT = 60

export interface PollMember {
  id: string
  name: string
  /** Read-model flag; production identity must be resolved server-side. */
  isMe: boolean
  submitted: boolean
  answers: DateAnswers
  notes?: DateNotes
}

export interface PollPreview {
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
  title: string
  note: string
  candidateDates: string[]
}

export interface PollDetail extends PollListItem {
  note: string
  candidateDates: string[]
  members: PollMember[]
  dateTags: Record<string, string>
}

export interface EditPollInput {
  title: string
  note: string
  addedDates: string[]
}

export interface PollRepository {
  list(): Promise<PollListItem[]>
  findByCode(code: string): Promise<PollListItem | null>
  join(code: string): Promise<PollListItem | null>
  findById(id: string): Promise<PollListItem | null>
  create(input: CreatePollInput): Promise<PollListItem>
  getDetail(id: string): Promise<PollDetail | null>
  saveAnswers(id: string, answers: DateAnswers, notes?: DateNotes): Promise<PollDetail>
  edit(id: string, input: EditPollInput): Promise<PollDetail>
}

export interface LocalIdentity { id: string; nickname: string }
export interface IdentityRepository {
  getProfile(): Promise<LocalIdentity>
  rename(nickname: string): Promise<LocalIdentity>
}
