import type { AnswerStatus, DateAnswers, DateNotes, PollDetail, PollMember } from '../types/poll'
import { buildCalendar, formatDateChip, spansYears } from './calendar'

export type AggregateStatus = AnswerStatus | 'unanswered'
export type ResultFilter = AggregateStatus | 'all'
export type ResultMode = 'summary' | 'vote'
export type SummaryScope = 'submitted' | 'joined'
export type RecommendationMode = 'best-effort' | 'all-free-only'
export interface SummaryPolicy {
  scope: SummaryScope
  recommendation: RecommendationMode
  showMemberAnswers: boolean
}

// User-confirmed 2026-12-25. Production must enforce the same rules server-side.
export const previewPolicy: SummaryPolicy = { scope: 'submitted', recommendation: 'best-effort', showMemberAnswers: true }

export const statusLabel: Record<AggregateStatus, string> = { free: '有空', tentative: '待定', busy: '不行', unanswered: '未回答' }

export interface DateSummary {
  key: string
  label: string
  tag: string
  status: AggregateStatus
  badge: string
  free: number
  tentative: number
  busy: number
  unanswered: number
  total: number
  rows: { status: AggregateStatus; label: string; count: number; people: { id: string; name: string; avatarRevision?: string; note?: string }[] }[]
}

export function nextAnswer(current?: AnswerStatus): AnswerStatus {
  return current === 'free' ? 'tentative' : current === 'tentative' ? 'busy' : 'free'
}

export function ownAnswers(poll: PollDetail): DateAnswers {
  return { ...(poll.members.find(member => member.isMe)?.answers ?? {}) }
}

export function ownNotes(poll: PollDetail): DateNotes {
  return { ...(poll.members.find(member => member.isMe)?.notes ?? {}) }
}

export function sameAnswers(left: Record<string, string>, right: Record<string, string>): boolean {
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key])
}

export function answerMembers(poll: PollDetail, policy: SummaryPolicy): PollMember[] {
  return poll.members.filter(member => policy.scope === 'joined' || member.submitted)
}

export function summarizeDates(poll: PollDetail, policy: SummaryPolicy = previewPolicy): DateSummary[] {
  const members = answerMembers(poll, policy)
  const showYear = spansYears(poll.candidateDates)
  return [...poll.candidateDates].sort().map(key => {
    const groups: Record<AggregateStatus, PollMember[]> = { free: [], tentative: [], busy: [], unanswered: [] }
    for (const member of members) groups[member.submitted ? member.answers[key] ?? 'unanswered' : 'unanswered'].push(member)
    const free = groups.free.length, tentative = groups.tentative.length, busy = groups.busy.length, unanswered = groups.unanswered.length, total = members.length
    // Missing answers can never be counted as free.
    const status: AggregateStatus = busy ? 'busy' : tentative ? 'tentative' : total > 0 && free === total ? 'free' : 'unanswered'
    const badge = status === 'busy' ? `${busy}人不行` : status === 'tentative' ? `${tentative}人待定` : status === 'free' ? `全员有空 ${free}/${total}` : total ? `${unanswered}人未回答` : '暂无标注'
    const rows = (['free', 'tentative', 'busy', 'unanswered'] as const).filter(group => groups[group].length > 0).map(group => ({
      status: group, label: statusLabel[group], count: groups[group].length,
      people: policy.showMemberAnswers ? groups[group].map(({ id, name, avatarRevision, notes }) => ({ id, name, avatarRevision, note: notes?.[key] })) : [],
    }))
    return { key, label: formatDateChip(key, showYear), tag: poll.dateTags[key] ?? '', status, badge, free, tentative, busy, unanswered, total, rows }
  })
}

export function getRecommendations(dates: DateSummary[], policy: SummaryPolicy = previewPolicy) {
  const allFree = dates.filter(date => date.status === 'free')
  if (allFree.length) return { kind: 'all-free' as const, dates: allFree }
  if (policy.recommendation === 'best-effort') {
    const answered = dates.filter(date => date.free + date.tentative + date.busy > 0)
    if (answered.length) {
      const maxFree = Math.max(...answered.map(date => date.free))
      const preferred = answered.filter(date => date.free === maxFree)
      const maxTentative = Math.max(...preferred.map(date => date.tentative))
      return { kind: 'best-effort' as const, dates: preferred.filter(date => date.tentative === maxTentative) }
    }
  }
  return { kind: 'none' as const, dates: [] as DateSummary[] }
}

export function resultMonths(poll: PollDetail, summaries: DateSummary[], mode: ResultMode, draft: DateAnswers, notes: DateNotes = {}) {
  const groups = new Map<string, DateSummary>()
  for (const summary of summaries) groups.set(summary.key, summary)
  const months = [...new Set(poll.candidateDates.map(key => key.slice(0, 7)))].sort()
  return months.map(key => {
    const [year, month] = key.split('-').map(Number)
    const calendar = buildCalendar(year, month, [])
    const candidateDates = poll.candidateDates.filter(date => date.startsWith(key))
    const indexes = calendar.map((cell, index) => groups.has(cell.key) ? index : -1).filter(index => index >= 0)
    // Keep at most one inactive week on each side, matching the prototype.
    const start = Math.max(0, Math.floor(indexes[0] / 7) * 7 - 7)
    const end = Math.min(calendar.length, (Math.floor(indexes[indexes.length - 1] / 7) + 2) * 7)
    return { key, title: `${year}年${month}月`, count: candidateDates.length, cells: calendar.slice(start, end).map(cell => {
      const summary = groups.get(cell.key)
      const status = mode === 'vote' ? draft[cell.key] ?? 'unanswered' : summary?.status ?? 'unanswered'
      return { ...cell, candidate: !!summary, status, hasNote: mode === 'vote' && !!notes[cell.key], subLabel: summary ? mode === 'vote' ? (status === 'unanswered' ? '未标' : statusLabel[status]) : `${summary.free}/${summary.total}` : '' }
    }) }
  })
}
