export type Availability = 'free' | 'tentative' | 'busy' | null
export type AnswerStatus = Exclude<Availability, null>
export type DateAnswers = Record<string, AnswerStatus>
export type DateNotes = Record<string, string>

export const DATE_NOTE_LIMIT = 60

export interface ProfileIdentity {
  id: string
  nickname: string
  wechatLinked?: boolean
  avatarRevision?: string
}

export interface MemberAvatar {
  memberId: string
  revision: string
}

export interface PollMember {
  id: string
  name: string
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
  status: AnswerStatus
}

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
  candidateDates?: string[]
  note?: string
  isDemo?: boolean
}

export interface PollDetail extends PollListItem {
  answerVersion?: string
  editVersion?: string
  note: string
  candidateDates: string[]
  members: PollMember[]
  dateTags: Record<string, string>
}

export interface CreatePollInput {
  requestId?: string
  title: string
  note: string
  candidateDates: string[]
}

export interface EditPollInput {
  title: string
  note: string
  addedDates: string[]
}

export interface PollRow {
  id: string
  code: string
  title: string
  note: string
  owner_id: string
  is_demo: boolean
  candidate_dates: string[]
  date_tags: Record<string, string> | null
  edit_version: number
  created_at: string
  updated_at: string
}

export interface PollMemberRow {
  id: string
  poll_id: string
  member_id: string
  nickname: string
  answers: DateAnswers
  notes: DateNotes
  answer_version: number
  created_at: string
  updated_at: string
}
