import { polls } from '../../services/poll'
import type { DateAnswers, DateNotes, PollDetail } from '../../types/poll'
import { DATE_NOTE_LIMIT } from '../../types/poll'
import { buildCalendar, currentMonth, formatDateChip, shiftMonth, toggleDate, WEEKDAYS } from '../../utils/calendar'
import { getRecommendations, nextAnswer, ownAnswers, ownNotes, resultMonths, sameAnswers, summarizeDates, previewPolicy, statusLabel } from '../../utils/results'
import type { ResultMode, ResultFilter, DateSummary } from '../../utils/results'

const avatarColors = ['#008378', '#855300', '#924628', '#00685f', '#3d4947', '#15803d']
const filters = [{ key: 'all', label: '全部日期' }, { key: 'free', label: '全员有空' }, { key: 'tentative', label: '有人待定' }, { key: 'busy', label: '有人不行' }, { key: 'unanswered', label: '未回答' }]

Page({
  data: {
    id: '', poll: null as PollDetail | null, loading: true, loadError: false,
    statusBarHeight: 20, navHeight: 44, navRight: 100,
    weekdays: WEEKDAYS, filters, mode: 'summary' as ResultMode, filter: 'all' as ResultFilter,
    draft: {} as DateAnswers, dirty: false, saving: false, leaveOpen: false,
    draftNotes: {} as DateNotes, noteKey: '', noteLabel: '', noteText: '', noteLimit: DATE_NOTE_LIMIT,
    noteChips: [] as { key: string; label: string; status: string; statusText: string; hasNote: boolean }[],
    summaries: [] as DateSummary[], details: [] as DateSummary[], selectedDate: '', activeMonth: '',
    popoverDate: null as DateSummary | null, popoverStyle: '',
    allMonths: [] as ReturnType<typeof resultMonths>, visibleMonths: [] as ReturnType<typeof resultMonths>, spanLabel: '',
    avatars: [] as { id: string; name: string; letter: string; color: string }[],
    recommendationText: '', recommendationBadge: '', recommendationCopy: '', recommendationKind: 'none',
    editOpen: false, editTitle: '', editNote: '', editYear: 2026, editMonth: 12, editAdded: [] as string[],
    editCells: [] as (ReturnType<typeof buildCalendar>[number] & { locked: boolean })[], editSaving: false, editDirty: false,
  },
  async onLoad(options) {
    const { statusBarHeight = 20, windowWidth } = wx.getWindowInfo()
    const capsule = wx.getMenuButtonBoundingClientRect()
    const valid = capsule.width > 0 && capsule.top >= statusBarHeight && capsule.left > 0
    this.setData({ id: options.id ?? '', statusBarHeight, navHeight: valid ? capsule.height + 2 * (capsule.top - statusBarHeight) : 44, navRight: valid ? windowWidth - capsule.left + 8 : 100 })
    await this.reload()
  },
  async reload() {
    this.setData({ loading: true, loadError: false })
    try {
      const poll = this.data.id ? await polls.getDetail(this.data.id) : null
      this.setData({ poll, draft: poll ? ownAnswers(poll) : {}, draftNotes: poll ? ownNotes(poll) : {}, loading: false })
      if (poll) this.refreshView()
    } catch { this.setData({ loading: false, loadError: true }) }
  },
  refreshView(callback?: () => void) {
    const poll = this.data.poll
    if (!poll) return
    // In voting mode the calendar reflects the private draft; summary sections
    // are hidden until the user saves or returns, so no draft changes are committed.
    const working = this.data.mode === 'vote' ? { ...poll, members: poll.members.map(member => member.isMe ? { ...member, answers: this.data.draft, notes: this.data.draftNotes, submitted: Object.keys(this.data.draft).length > 0 } : member) } : poll
    const summaries = summarizeDates(working)
    const recommendation = getRecommendations(summaries)
    const months = resultMonths(working, summaries, this.data.mode, this.data.draft, this.data.draftNotes)
    const noteChips = this.data.mode === 'vote' ? poll.candidateDates.filter(key => this.data.draft[key] || this.data.draftNotes[key]).sort().map(key => {
      const status = this.data.draft[key] ?? 'unanswered'
      return { key, label: formatDateChip(key), status, statusText: statusLabel[status], hasNote: !!this.data.draftNotes[key] }
    }) : []
    const chosen = recommendation.dates.map(date => date.label).join('、')
    const maxFree = recommendation.dates[0]?.free ?? 0
    const total = recommendation.dates[0]?.total ?? 0
    const selectedDate = poll.candidateDates.includes(this.data.selectedDate) ? this.data.selectedDate : recommendation.dates[0]?.key ?? poll.candidateDates[0] ?? ''
    const activeMonth = months.some(month => month.key === this.data.activeMonth) ? this.data.activeMonth : selectedDate.slice(0, 7)
    const details = summaries.filter(date => this.data.filter === 'all' || date.status === this.data.filter)
    const spanLabel = months.length ? `${months[0].key.replace('-', '.')}${months.length > 1 ? ` – ${months[months.length - 1].key.replace('-', '.')}` : ''}` : ''
    const recommendationText = recommendation.kind === 'all-free' ? `${chosen} 全员 ${total}/${total} 人均有空。` : recommendation.kind === 'best-effort' ? `${chosen} 有空 ${maxFree}/${total} 人，供大家协商。` : poll.submittedCount ? '暂无全员有空的日期，请结合标注情况协商时间。' : '暂无已提交的标注，邀请好友填写后即可查看推荐。'
    const recommendationBadge = recommendation.kind === 'all-free' ? `${recommendation.dates.length} 天全员有空` : recommendation.kind === 'best-effort' ? `${recommendation.dates.length} 天推荐` : '暂无推荐'
    this.setData({ summaries, details, selectedDate, activeMonth, allMonths: months, visibleMonths: months.length <= 3 ? months : months.filter(month => month.key === activeMonth), spanLabel, noteChips,
      avatars: previewPolicy.showMemberAnswers ? poll.members.map((member, index) => ({ id: member.id, name: member.name, letter: member.name.slice(0, 1), color: avatarColors[index % avatarColors.length] })) : [],
      recommendationText, recommendationBadge, recommendationKind: recommendation.kind, recommendationCopy: recommendation.dates.length ? `${poll.title}\n${chosen}\n${recommendation.kind === 'all-free' ? `全员 ${total}/${total} 人有空` : `${maxFree}/${total} 人有空（推荐，非全员有空）`}` : '',
    }, callback)
  },
  refreshDirty() {
    const dirty = !!this.data.poll && (!sameAnswers(ownAnswers(this.data.poll), this.data.draft) || !sameAnswers(ownNotes(this.data.poll), this.data.draftNotes))
    this.setData({ dirty }); this.syncGuard()
  },
  syncGuard() {
    if (this.data.dirty || this.data.editDirty) {
      if (typeof wx.enableAlertBeforeUnload === 'function') wx.enableAlertBeforeUnload({ message: '尚有未保存的修改，确定返回？' })
    } else if (typeof wx.disableAlertBeforeUnload === 'function') wx.disableAlertBeforeUnload({})
  },
  pickMonth(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key
    if (!this.data.allMonths.some(month => month.key === key)) return
    this.setData({ activeMonth: key }); this.refreshView()
  },
  pickFilter(event: WechatMiniprogram.TouchEvent) {
    const filter = event.currentTarget.dataset.filter as ResultFilter
    if (!filters.some(item => item.key === filter)) return
    this.setData({ filter }); this.refreshView()
  },
  tapDate(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key
    if (!this.data.poll?.candidateDates.includes(key) || this.data.saving || this.data.noteKey) return
    this.setData({ selectedDate: key, activeMonth: key.slice(0, 7) })
    if (this.data.mode === 'vote') {
      const next = nextAnswer(this.data.draft[key]); this.setData({ draft: { ...this.data.draft, [key]: next } }); this.refreshDirty(); this.refreshView()
      wx.showToast({ title: `${formatDateChip(key)} 已标为${statusLabel[next]}`, icon: 'none', duration: 700 })
    } else {
      const date = this.data.summaries.find(item => item.key === key)
      if (!date) return
      const { windowWidth = 375, windowHeight = 800, safeArea } = wx.getWindowInfo()
      const touch = event.changedTouches?.[0] ?? event.touches?.[0]
      const x = touch?.clientX ?? windowWidth / 2
      const y = touch?.clientY ?? windowHeight / 2
      const width = Math.min(340, windowWidth - 24)
      const left = Math.max(12, Math.min(x - width / 2, windowWidth - width - 12))
      // Keep the card beside the tapped date and clear of the fixed controls.
      const topLimit = this.data.statusBarHeight + this.data.navHeight + 8
      const bottomLimit = windowHeight - Math.max(0, windowHeight - (safeArea?.bottom ?? windowHeight)) - 72
      const below = bottomLimit - y - 24
      const above = y - 24 - topLimit
      const showBelow = below >= 200 || below >= above
      const available = showBelow ? below : above
      const position = available < 160
        ? `top:${topLimit}px;max-height:${bottomLimit - topLimit}px;`
        : showBelow
          ? `top:${y + 24}px;max-height:${below}px;`
          : `bottom:${windowHeight - y + 24}px;max-height:${above}px;`
      this.setData({ popoverDate: date, popoverStyle: `left:${left}px;width:${width}px;${position}` })
    }
  },
  closeDatePopover() { this.setData({ popoverDate: null, popoverStyle: '' }) },
  openDateNote(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key
    if (this.data.mode !== 'vote' || this.data.saving || this.data.noteKey || !this.data.poll?.candidateDates.includes(key)) return
    this.setData({ noteKey: key, noteLabel: formatDateChip(key, false), noteText: this.data.draftNotes[key] ?? '' })
  },
  inputDateNote(event: WechatMiniprogram.Input) {
    if (!this.data.noteKey || this.data.saving) return
    const noteText = event.detail.value.slice(0, DATE_NOTE_LIMIT)
    const draftNotes = { ...this.data.draftNotes }
    if (noteText.trim()) draftNotes[this.data.noteKey] = noteText.trim()
    else delete draftNotes[this.data.noteKey]
    this.setData({ noteText, draftNotes })
    this.refreshDirty()
  },
  closeDateNote() {
    if (!this.data.noteKey) return
    this.setData({ noteKey: '', noteLabel: '', noteText: '' })
    this.refreshView()
  },
  tapDetail(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key
    if (!this.data.poll?.candidateDates.includes(key)) return
    this.setData({ selectedDate: key, activeMonth: key.slice(0, 7) }); this.refreshView()
  },
  resetDraft() {
    if (this.data.mode !== 'vote' || this.data.saving) return
    this.setData({ draft: {}, draftNotes: {} }); this.refreshDirty(); this.refreshView()
  },
  async primaryAction() {
    if (!this.data.poll || this.data.saving) return
    if (this.data.mode === 'summary') {
      this.setData({ mode: 'vote', draft: ownAnswers(this.data.poll), draftNotes: ownNotes(this.data.poll), dirty: false, filter: 'all', popoverDate: null, popoverStyle: '' })
      // Wait for the summary sections to disappear; otherwise a scroll based on
      // the previous page height can leave the new top controls off-screen.
      this.refreshView(() => wx.pageScrollTo({ scrollTop: 0, duration: 0 }))
    } else await this.saveVote()
  },
  returnToSummary(poll: PollDetail) {
    this.setData({ poll, draft: ownAnswers(poll), draftNotes: ownNotes(poll), noteKey: '', noteLabel: '', noteText: '', mode: 'summary', dirty: false, saving: false, filter: 'all', leaveOpen: false })
    this.syncGuard()
    this.refreshView(() => wx.pageScrollTo({ selector: '#recommendation-card', offsetTop: -(this.data.statusBarHeight + this.data.navHeight + 8), duration: 0 }))
  },
  async saveVote() {
    if (!this.data.poll || this.data.saving) return
    this.setData({ leaveOpen: false, saving: true })
    try {
      const poll = this.data.dirty ? await polls.saveAnswers(this.data.poll.id, this.data.draft, this.data.draftNotes) : this.data.poll
      this.returnToSummary(poll)
      wx.showToast({ title: '已返回统计', icon: 'none' })
    } catch { this.setData({ saving: false }); wx.showToast({ title: '保存失败，标注已保留，请重试', icon: 'none' }) }
  },
  async saveAndBack() { await this.saveVote() },
  requestBack() {
    if (this.data.saving || this.data.editSaving) return
    if (this.data.noteKey) { this.closeDateNote(); return }
    if (this.data.popoverDate) { this.closeDatePopover(); return }
    if (this.data.editOpen) { this.closeEdit(); return }
    if (this.data.mode === 'vote' && this.data.poll) {
      if (this.data.dirty) this.setData({ leaveOpen: true })
      else this.returnToSummary(this.data.poll)
      return
    }
    this.goHome()
  },
  closeLeave() { this.setData({ leaveOpen: false }) },
  discardAndBack() { if (this.data.poll && !this.data.saving) this.returnToSummary(this.data.poll) },
  goHome() {
    const navigate = () => wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/home/index' }) })
    if (typeof wx.disableAlertBeforeUnload === 'function') wx.disableAlertBeforeUnload({ complete: navigate })
    else navigate()
  },
  copyCode() { if (this.data.poll) wx.setClipboardData({ data: this.data.poll.code, fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) }) },
  copyBest() {
    if (!this.data.recommendationCopy) { wx.showToast({ title: '暂无可复制的推荐日期', icon: 'none' }); return }
    wx.setClipboardData({ data: this.data.recommendationCopy, fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) })
  },
  sharePreview() {
    wx.showModal({ title: '本地分享演示', content: '当前统计表及标注仅保存在本机，尚不能邀请其他设备的好友填写。正式分享将在真实后端接入后验证。', confirmText: '复制编号', success: result => { if (result.confirm) this.copyCode() } })
  },
  openEdit() {
    const poll = this.data.poll
    if (!poll?.createdByMe || this.data.mode !== 'summary' || this.data.saving) return
    const first = poll.candidateDates[0]
    const { year, month } = first ? { year: Number(first.slice(0, 4)), month: Number(first.slice(5, 7)) } : currentMonth()
    this.setData({ editOpen: true, editTitle: poll.title, editNote: poll.note, editYear: year, editMonth: month, editAdded: [], editDirty: false }); this.refreshEditCalendar()
  },
  refreshEditCalendar() {
    const existing = new Set(this.data.poll?.candidateDates ?? [])
    this.setData({ editCells: buildCalendar(this.data.editYear, this.data.editMonth, this.data.editAdded).map(cell => ({ ...cell, locked: existing.has(cell.key) })) })
  },
  editInputTitle(event: WechatMiniprogram.Input) { this.setData({ editTitle: event.detail.value.slice(0, 32) }); this.refreshEditDirty() },
  editInputNote(event: WechatMiniprogram.Input) { this.setData({ editNote: event.detail.value.slice(0, 60) }); this.refreshEditDirty() },
  refreshEditDirty() {
    const poll = this.data.poll
    this.setData({ editDirty: !!poll && (this.data.editTitle !== poll.title || this.data.editNote !== poll.note || this.data.editAdded.length > 0) }); this.syncGuard()
  },
  editShift(event: WechatMiniprogram.TouchEvent) {
    const delta = Number(event.currentTarget.dataset.delta)
    if (delta !== -1 && delta !== 1) return
    const { year, month } = shiftMonth(this.data.editYear, this.data.editMonth, delta)
    this.setData({ editYear: year, editMonth: month }); this.refreshEditCalendar()
  },
  editPickDate(event: WechatMiniprogram.CustomEvent<{ key: string }>) {
    if (this.data.editSaving || this.data.poll?.candidateDates.includes(event.detail.key)) return
    this.setData({ editAdded: toggleDate(this.data.editAdded, event.detail.key) }); this.refreshEditCalendar(); this.refreshEditDirty()
  },
  closeEdit() {
    if (this.data.editSaving) return
    const close = () => { this.setData({ editOpen: false, editDirty: false }); this.syncGuard() }
    if (this.data.editDirty) wx.showModal({ title: '放弃修改？', content: '未保存的统计表修改将不会保留。', confirmText: '放弃修改', success: result => { if (result.confirm) close() } })
    else close()
  },
  async saveEdit() {
    if (!this.data.poll || this.data.editSaving) return
    if (!this.data.editTitle.trim()) { wx.showToast({ title: '请填写统计表主题', icon: 'none' }); return }
    this.setData({ editSaving: true })
    try {
      const poll = await polls.edit(this.data.poll.id, { title: this.data.editTitle, note: this.data.editNote, addedDates: this.data.editAdded })
      this.setData({ poll, draft: ownAnswers(poll), draftNotes: ownNotes(poll), editOpen: false, editDirty: false, editSaving: false }); this.syncGuard(); this.refreshView(); wx.showToast({ title: '已保存修改', icon: 'success' })
    } catch { this.setData({ editSaving: false }); wx.showToast({ title: '修改失败，已保留输入，请重试', icon: 'none' }) }
  },
  stopBubble() {},
})

