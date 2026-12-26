import type { AnswerStatus, DateAnswers, PollDetail, PollListItem, PollMember } from '../../types/poll'

// Explicit design fixtures, not real participants or production statistics.
const fixtures: PollListItem[] = [
  {
    id: 'demo-284910', code: '284910', title: '元旦跨年聚餐 & 桌游局', creator: '林晓',
    createdByMe: false, submittedCount: 6, memberCount: 6,
    myAnswerSubmitted: true, allFreeDays: 2,
    previews: [
      { dateKey: '2027-01-01', dateLabel: '1/1', freeCount: 6, totalCount: 6, status: 'free' },
      { dateKey: '2027-01-03', dateLabel: '1/3', freeCount: 6, totalCount: 6, status: 'free' },
      { dateKey: '2027-01-02', dateLabel: '1/2', freeCount: 5, totalCount: 6, status: 'tentative' },
    ],
  },
  {
    id: 'demo-613045', code: '613045', title: '产品设计组 1月团建日', creator: '陈默',
    createdByMe: false, submittedCount: 5, memberCount: 8,
    myAnswerSubmitted: false, allFreeDays: 0, previews: [], candidateLabel: '1月15日 – 1月23日',
  },
  {
    id: 'demo-409218', code: '409218', title: '周末羽毛球约球 · 第12期', creator: '我',
    createdByMe: true, submittedCount: 8, memberCount: 8,
    myAnswerSubmitted: true, allFreeDays: 0, previews: [],
  },
  {
    id: 'demo-752831', code: '752831', title: '春节前老友火锅局', creator: '苏菲',
    createdByMe: false, submittedCount: 5, memberCount: 5,
    myAnswerSubmitted: true, allFreeDays: 0, previews: [],
  },
]

const firstDates = ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-08', '2027-01-09', '2027-01-10']
const firstNames = ['林晓', '陈默', '阿K', '苏菲', '周周', '大宇(我)']
const firstStatuses = ['ffftff', 'ffffff', 'fffftf', 'ffffff', 'bbftfb', 'ftffft', 'ffbfff', 'ffftff']
const decode: Record<string, AnswerStatus> = { f: 'free', t: 'tentative', b: 'busy' }
function demoSelf(submitted = false, answers: DateAnswers = {}): PollMember { return { id: 'demo-me', name: '大宇(我)', isMe: true, submitted, answers } }
function firstDetail(base: PollListItem): PollDetail {
  const members = firstNames.map((name, index) => ({
    id: index === 5 ? 'demo-me' : `demo-person-${index}`, name, isMe: index === 5, submitted: true,
    answers: Object.fromEntries(firstDates.map((key, dateIndex) => [key, decode[firstStatuses[dateIndex][index]]])),
  }))
  return { ...base, note: '12月31日晚上7点开局，请大家提前标好有空时间', candidateDates: [...firstDates], members,
    dateTags: { '2026-12-31': '跨年夜', '2027-01-01': '元旦', '2027-01-03': '假期最后一天', '2027-01-04': '调休/复工' } }
}
function otherDetail(base: PollListItem, dates: string[]): PollDetail {
  // Explicitly fictional answers for the other demo cards; counts match the home fixture.
  const names = ['陈默', '林晓', '阿K', '苏菲', '周周', '小夏', '明明', '大宇(我)']
  const others = names.slice(0, base.memberCount - 1).map((name, index): PollMember => {
    const submitted = index < base.submittedCount - (base.myAnswerSubmitted ? 1 : 0)
    const answers: DateAnswers = submitted ? Object.fromEntries(dates.map((key, pos) => [key, (['free', 'free', 'tentative', 'busy'] as const)[(index + pos) % 4]])) : {}
    return { id: `demo-${base.code}-${index}`, name, isMe: false, submitted, answers }
  })
  const answers: DateAnswers = base.myAnswerSubmitted ? Object.fromEntries(dates.map(key => [key, 'free'])) : {}
  return { ...base, note: '', candidateDates: dates, members: [...others, demoSelf(base.myAnswerSubmitted, answers)], dateTags: {} }
}
export const demoDetails = [
  firstDetail(fixtures[0]),
  otherDetail(fixtures[1], ['2027-01-15', '2027-01-16', '2027-01-17', '2027-01-22', '2027-01-23']),
  otherDetail(fixtures[2], ['2026-12-27', '2026-12-28']),
  otherDetail(fixtures[3], ['2026-01-18', '2026-01-20']),
]


