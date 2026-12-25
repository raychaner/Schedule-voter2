import { polls } from '../../services/poll'
import { applyMonthShortcut, buildCalendar, currentMonth, selectedDateChips, shiftMonth, shortcutState, toggleDate } from '../../utils/calendar'
import type { CalendarCell, MonthShortcut } from '../../utils/calendar'
import { validateCreatePoll } from '../../utils/create'

const topics = [
  { label: '周末聚餐', value: '周末聚餐 & 桌游' },
  { label: '户外露营', value: '户外露营 & 烧烤' },
  { label: '部门团建', value: '部门团建活动' },
  { label: '项目同步会', value: '项目复盘同步会' },
]

Page({
  data: {
    title: '', note: '', topics,
    year: 2026, month: 12, yearPicker: 2026,
    months: Array.from({ length: 12 }, (_, i) => i + 1),
    selectedDates: [] as string[],
    selectedChips: [] as { key: string; label: string }[],
    cells: [] as CalendarCell[],
    shortcuts: { weekends: false, workdays: false, all: false },
    statusBarHeight: 20, navHeight: 44, navRight: 100,
    yearModalOpen: false, leaveModalOpen: false, dirty: false,
    saving: false, savedId: '',
  },
  onLoad() {
    const { statusBarHeight = 20, windowWidth } = wx.getWindowInfo()
    const capsule = wx.getMenuButtonBoundingClientRect()
    const valid = capsule.width > 0 && capsule.top >= statusBarHeight && capsule.left > 0
    const { year, month } = currentMonth()
    this.setData({ statusBarHeight, navHeight: valid ? capsule.height + 2 * (capsule.top - statusBarHeight) : 44, navRight: valid ? windowWidth - capsule.left + 8 : 100 })
    this.refreshCalendar(year, month, [])
  },
  refreshCalendar(year: number, month: number, selectedDates: string[]) {
    this.setData({ year, month, selectedDates, cells: buildCalendar(year, month, selectedDates), selectedChips: selectedDateChips(selectedDates, year), shortcuts: shortcutState(year, month, selectedDates) })
  },
  refreshDirty() {
    const dirty = !!(this.data.title || this.data.note || this.data.selectedDates.length) && !this.data.savedId
    if (dirty === this.data.dirty) return
    this.setData({ dirty })
    // Supported native back actions use the platform's two-choice fallback.
    // WeChat does not intercept swipe-back or mini-program exit; the visible
    // in-page back button uses our three-choice dialog instead.
    if (dirty && typeof wx.enableAlertBeforeUnload === 'function') {
      wx.enableAlertBeforeUnload({ message: '当前主题或候选日期尚未保存，确定返回？' })
    } else if (!dirty && typeof wx.disableAlertBeforeUnload === 'function') {
      wx.disableAlertBeforeUnload({})
    }
  },
  inputTitle(event: WechatMiniprogram.Input) {
    if (this.data.saving || this.data.savedId) return
    this.setData({ title: event.detail.value.slice(0, 32) }); this.refreshDirty()
  },
  inputNote(event: WechatMiniprogram.Input) {
    if (this.data.saving || this.data.savedId) return
    this.setData({ note: event.detail.value.slice(0, 60) }); this.refreshDirty()
  },
  chooseTopic(event: WechatMiniprogram.TouchEvent) {
    if (this.data.saving || this.data.savedId) return
    const value = event.currentTarget.dataset.topic
    if (typeof value === 'string') { this.setData({ title: value }); this.refreshDirty() }
  },
  changeMonth(event: WechatMiniprogram.TouchEvent) {
    const delta = Number(event.currentTarget.dataset.delta)
    if (delta !== -1 && delta !== 1) return
    const { year, month } = shiftMonth(this.data.year, this.data.month, delta)
    this.refreshCalendar(year, month, this.data.selectedDates)
  },
  openYearPicker() { this.setData({ yearModalOpen: true, yearPicker: this.data.year }) },
  closeYearPicker() { this.setData({ yearModalOpen: false }) },
  changePickerYear(event: WechatMiniprogram.TouchEvent) {
    const delta = Number(event.currentTarget.dataset.delta)
    if (delta !== -1 && delta !== 1) return
    this.setData({ yearPicker: Math.max(1, Math.min(9999, this.data.yearPicker + delta)) })
  },
  chooseMonth(event: WechatMiniprogram.TouchEvent) {
    const month = Number(event.currentTarget.dataset.month)
    if (!Number.isInteger(month) || month < 1 || month > 12) return
    this.refreshCalendar(this.data.yearPicker, month, this.data.selectedDates)
    this.closeYearPicker()
  },
  goToCurrentMonth() {
    const { year, month } = currentMonth()
    this.refreshCalendar(year, month, this.data.selectedDates)
    this.closeYearPicker()
  },
  selectDate(event: WechatMiniprogram.CustomEvent<{ key: string }>) {
    if (this.data.saving || this.data.savedId) return
    this.refreshCalendar(this.data.year, this.data.month, toggleDate(this.data.selectedDates, event.detail.key))
    this.refreshDirty()
  },
  removeDate(event: WechatMiniprogram.TouchEvent) {
    if (this.data.saving || this.data.savedId) return
    const key = event.currentTarget.dataset.key
    this.refreshCalendar(this.data.year, this.data.month, this.data.selectedDates.filter(date => date !== key))
    this.refreshDirty()
  },
  shortcut(event: WechatMiniprogram.TouchEvent) {
    if (this.data.saving || this.data.savedId) return
    const action = event.currentTarget.dataset.action as MonthShortcut
    if (!['weekends', 'workdays', 'all', 'clear'].includes(action)) return
    const previous = this.data.shortcuts
    const month = this.data.month
    const next = applyMonthShortcut(this.data.year, month, this.data.selectedDates, action)
    this.refreshCalendar(this.data.year, month, next); this.refreshDirty()
    const label = action === 'weekends' ? '周末' : action === 'workdays' ? '工作日' : '全部日期'
    const feedback = action === 'clear' ? `已清空${month}月所选日期` : `${previous[action] ? '已取消' : '已选中'}${month}月${label}`
    wx.showToast({ title: feedback, icon: 'none' })
  },
  stopBubble() {},
  requestBack() {
    if (this.data.saving) return
    if (this.data.dirty) this.setData({ leaveModalOpen: true })
    else this.goHome()
  },
  closeLeave() { this.setData({ leaveModalOpen: false }) },
  goHome() {
    const navigate = () => wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/home/index' }) })
    if (typeof wx.disableAlertBeforeUnload === 'function') wx.disableAlertBeforeUnload({ complete: navigate })
    else navigate()
  },
  discard() {
    this.setData({ dirty: false, leaveModalOpen: false })
    this.goHome()
  },
  async submit() {
    if (this.data.saving) return
    this.closeLeave()
    if (this.data.savedId) { this.openSavedPoll(); return }
    const input = { title: this.data.title.trim(), note: this.data.note.trim(), candidateDates: [...this.data.selectedDates] }
    const error = validateCreatePoll(input)
    if (error) { wx.showToast({ title: error, icon: 'none' }); return }
    this.setData({ saving: true })
    try {
      const poll = await polls.create(input)
      this.setData({ savedId: poll.id, dirty: false })
      this.openSavedPoll()
    } catch {
      this.setData({ saving: false })
      wx.showToast({ title: '生成失败，已保留填写内容，请重试', icon: 'none' })
    }
  },
  openSavedPoll() {
    this.setData({ saving: true })
    const navigate = () => wx.redirectTo({
      url: `/pages/results/index?id=${encodeURIComponent(this.data.savedId)}`,
      fail: () => { this.setData({ saving: false }); wx.showToast({ title: '已生成，请重试打开统计表', icon: 'none' }) },
    })
    if (typeof wx.disableAlertBeforeUnload === 'function') wx.disableAlertBeforeUnload({ complete: navigate })
    else navigate()
  },
})
