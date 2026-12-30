import type { CreatePollInput } from '../types/poll'
import { isDateKey } from './calendar'

export function validateCreatePoll(input: CreatePollInput): string | null {
  const title = input.title.trim()
  if (!title) return '请先填写活动或会议主题'
  if (title.length > 32) return '活动主题最多 32 个字符'
  if ((input.note?.trim().length ?? 0) > 60) return '补充说明最多 60 个字符'
  if (!input.candidateDates.length) return '请至少选择 1 个候选日期'
  if (!input.candidateDates.every(isDateKey)) return '候选日期无效，请重新选择'
  return null
}
