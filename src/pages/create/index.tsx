import { useEffect, useRef, useState } from "react"
import { View, Text, Image, ScrollView } from "@tarojs/components"
import Taro from "@tarojs/taro"
import { ScheduleButton, ScheduleInput, ScheduleHeader } from "../../components/schedule-ui"
import { CandidateCalendar } from "../../components/candidate-calendar"
import { ReleaseConfigError } from "../../components/release-config-error"
import { backToHome, disableNativeLeaveAlert } from "../../services/platform/navigation"
import { LocalWriteUnavailableError } from "../../services/local/storage-adapter"
import { home, identity, polls, releaseDemoBlocked } from "../../services/poll"
import { PollConflictError, SessionExpiredError } from "../../types/poll"
import { applyMonthShortcut, buildCalendar, currentMonth, selectedDateChips, shiftMonth, shortcutState, toggleDate, type MonthShortcut } from "../../utils/calendar"
import { validateCreatePoll } from "../../utils/create"
import left from "../../assets/icons/left-muted.svg"
import right from "../../assets/icons/chevron-muted.svg"
import down from "../../assets/icons/down-muted.svg"
import check from "../../assets/icons/check-white.svg"
import warning from "../../assets/icons/warning-amber.svg"
import "./index.css"

const topics = [
  { label: "周末聚餐", value: "周末聚餐 & 桌游" },
  { label: "户外露营", value: "户外露营 & 烧烤" },
  { label: "部门团建", value: "部门团建活动" },
  { label: "项目同步会", value: "项目复盘同步会" },
]
const months = Array.from({ length: 12 }, (_, i) => i + 1)

function createRequestId() {
  // Only for retry deduplication. The authenticated session determines ownership.
  const suffix = () => Math.random().toString(36).slice(2)
  return [Date.now().toString(36), suffix(), suffix()].join("-")
}

export default function CreatePage() {
  return releaseDemoBlocked ? <ReleaseConfigError /> : <CreatePageContent />
}

function CreatePageContent() {
  const [title, setTitle] = useState("")
  const [{ year, month }, setMonth] = useState(currentMonth)
  const [yearPicker, setYearPicker] = useState(year)
  const [selectedDates, setSelectedDates] = useState<string[]>([])
  const [yearModalOpen, setYearModalOpen] = useState(false)
  const [leaveModalOpen, setLeaveModalOpen] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [saving, setSaving] = useState(false)
  const [savedId, setSavedId] = useState("")
  const saveLock = useRef(false)
  const savedIdRef = useRef("")
  const attempt = useRef<{ draft: string; requestId: string } | null>(null)
  const needsIdentityCheck = useRef(false)
  useEffect(() => home.onSessionExpired?.(() => {
    needsIdentityCheck.current = true
    setSubmitError("会话已失效，重新生成前请确认身份")
  }), [])
  const dirty = !!(title || selectedDates.length) && !savedId
  const locked = saving || !!savedId
  const cells = buildCalendar(year, month, selectedDates)
  const selectedChips = selectedDateChips(selectedDates, year)
  const shortcuts = shortcutState(year, month, selectedDates)
  useEffect(() => {
    if (Taro.getEnv() !== Taro.ENV_TYPE.WEAPP) return
    if (dirty && typeof Taro.enableAlertBeforeUnload === "function") {
      try { void Promise.resolve(Taro.enableAlertBeforeUnload({ message: "当前主题或候选日期尚未保存，确定返回？" })).catch(() => {}) } catch { /* unsupported older runtime */ }
    } else { void disableNativeLeaveAlert() }
  }, [dirty])
  function changeMonth(delta: number) { setMonth(prev => shiftMonth(prev.year, prev.month, delta)) }
  function openYearPicker() { setYearPicker(year); setYearModalOpen(true) }
  function chooseMonth(value: number) { setMonth({ year: yearPicker, month: value }); setYearModalOpen(false) }
  function goToCurrentMonth() { setMonth(currentMonth()); setYearModalOpen(false) }
  function shortcut(action: MonthShortcut) {
    if (saveLock.current || savedIdRef.current) return
    setSelectedDates(previous => applyMonthShortcut(year, month, previous, action))
    const label = action === "weekends" ? "周末" : action === "workdays" ? "工作日" : "全部日期"
    const feedback = action === "clear" ? "已清空" + month + "月所选日期" : (shortcuts[action] ? "已取消" : "已选中") + month + "月" + label
    void Taro.showToast({ title: feedback, icon: "none" })
  }
  async function goHome() {
    await disableNativeLeaveAlert()
    try { await backToHome() }
    catch { void Taro.showToast({ title: "返回失败，请重试", icon: "none" }) }
  }
  function requestBack() {
    if (saveLock.current) return
    if (dirty) setLeaveModalOpen(true)
    else void goHome()
  }
  async function submit() {
    if (saveLock.current) return
    let openingKey: string | undefined
    setLeaveModalOpen(false); setSubmitError("")
    if (!savedIdRef.current) {
      const input = { title: title.trim(), candidateDates: [...selectedDates] }
      const validationError = validateCreatePoll(input)
      if (validationError) { void Taro.showToast({ title: validationError, icon: "none" }); return }
      saveLock.current = true; setSaving(true)
      try {
        if (needsIdentityCheck.current) {
          const profile = await identity.getProfile()
          const confirmed = await Taro.showModal({
            title: "原会话已失效",
            content: `当前身份为${profile.wechatLinked ? "微信用户" : "游客"}「${profile.nickname}」。是否使用这个身份新建统计表？`,
            confirmText: "确认新建", cancelText: "取消",
          })
          if (!confirmed.confirm) { saveLock.current = false; setSaving(false); return }
          needsIdentityCheck.current = false
        }
        const draft = JSON.stringify(input)
        if (attempt.current?.draft !== draft) {
          attempt.current = { draft, requestId: createRequestId() }
        }
        const poll = await polls.create({ ...input, requestId: attempt.current.requestId })
        openingKey = poll.openingKey
        savedIdRef.current = poll.id; setSavedId(poll.id)
      } catch (error) {
        saveLock.current = false; setSaving(false)
        if (error instanceof SessionExpiredError) needsIdentityCheck.current = true
        const message = error instanceof LocalWriteUnavailableError || error instanceof SessionExpiredError
          ? error.message : error instanceof PollConflictError ? "该统计表可能已修改，请返回首页查看" : "未能确认生成结果，请保留原内容重试"
        setSubmitError(message)
        void Taro.showToast({ title: "生成失败，已保留填写内容", icon: "none" })
        return
      }
    }
    saveLock.current = true; setSaving(true)
    try {
      await disableNativeLeaveAlert()
      const opening = openingKey ? "&opening=" + encodeURIComponent(openingKey) : ""
      await Taro.redirectTo({ url: "/pages/results/index?id=" + encodeURIComponent(savedIdRef.current) + "&mode=vote" + opening })
    } catch {
      if (openingKey) polls.discardOpeningDetail?.(openingKey)
      saveLock.current = false; setSaving(false)
      setSubmitError("统计表已保存。请点「开始标注」重新打开。")
      void Taro.showToast({ title: "已生成，请重试打开统计表", icon: "none" })
    }
  }
  return <View className={"schedule-page create-page" + (submitError ? " create-submit-failed" : "")}>
    <ScheduleHeader title="新建统计表" onBack={requestBack} />
    <View className="create-main">
      <View className="intro"><Text className="intro-title serif">发起一次时间统计</Text><Text className="body-copy">填好主题并点选开放投票的候选日期，群友就能用绿、黄、红标出各自有空的日子。</Text></View>
      <View className="form-card">
        <View className="field"><Text className="field-title">活动或会议主题</Text><ScheduleInput className="form-input" value={title} placeholder="例如：元旦跨年聚餐 & 桌游局" placeholderClass="input-placeholder" maxlength={32} onInput={e => { if (!locked) setTitle(e.detail.value.slice(0, 32)) }} disabled={locked} /></View>
        <ScrollView className="topics-scroll" scrollX showScrollbar={false} enhanced><View className="topic-list">{topics.map(topic => <View aria-role="button" className="topic-chip" key={topic.label} hoverClass="pressed" onClick={() => { if (!locked) setTitle(topic.value) }}>{topic.label}</View>)}</View></ScrollView>
      </View>
      <View className="calendar-card">
        <View className="card-heading"><View className="card-heading-text"><Text className="card-title">选择可投票日期</Text><Text className="field-label">点选日期即可加入或取消候选</Text></View><Text className="selected-count mono">已选 {selectedDates.length} 天</Text></View>
        <View className="month-navigation">
          <View aria-role="button" className="round-button" onClick={() => changeMonth(-1)} aria-label="上个月"><Image className="icon" src={left} mode="aspectFit" /></View>
          <View aria-role="button" className="month-button" onClick={openYearPicker}><Text>{year}年{month}月</Text><Image className="icon icon-small" src={down} mode="aspectFit" /></View>
          <View aria-role="button" className="round-button" onClick={() => changeMonth(1)} aria-label="下个月"><Image className="icon" src={right} mode="aspectFit" /></View>
        </View>
        <View className="shortcut-bar"><View className="shortcut-list">
          {(["weekends", "workdays", "all"] as const).map((action, i) => <View key={action} aria-role="button" className={"shortcut " + (shortcuts[action] ? "shortcut-selected" : "")} onClick={() => shortcut(action)}>{["本月周末", "本月工作日", "本月全选"][i]}</View>)}
        </View><View aria-role="button" className="clear-month" onClick={() => shortcut("clear")}>清空本月</View></View>
        <CandidateCalendar cells={cells} disabled={locked} onToggle={key => { if (!locked) setSelectedDates(previous => toggleDate(previous, key)) }} />
        <View className="selected-preview"><Text className="field-label">已选候选日期</Text>{!selectedChips.length ? <Text className="body-copy">请在上方日历点选至少 1 天作为候选日期</Text> : <View className="selected-list">{selectedChips.map(item => <View aria-role="button" key={item.key} className="selected-chip" onClick={() => { if (!locked) setSelectedDates(previous => previous.filter(date => date !== item.key)) }} aria-label={"移除 " + item.label}><Text>{item.label}</Text><Text className="remove-mark">×</Text></View>)}</View>}</View>
      </View>
    </View>
    <View className="bottom-action">{!!submitError && <View className="submit-error" role="alert">{submitError}</View>}<ScheduleButton className="primary-button" onClick={() => { void submit() }} disabled={saving}><Image className="icon" src={check} mode="aspectFit" />{saving ? "正在生成…" : savedId ? "开始标注" : "生成统计表"}</ScheduleButton></View>
    {yearModalOpen && <View className="modal-backdrop" onClick={() => setYearModalOpen(false)}><View className="modal-card" onClick={e => e.stopPropagation()}>
      <View className="modal-title-row"><Text className="field-title">选择年月</Text><View aria-role="button" className="modal-close" onClick={() => setYearModalOpen(false)} aria-label="关闭弹窗">×</View></View>
      <View className="year-navigation"><View aria-role="button" className="round-button year-arrow" onClick={() => setYearPicker(prev => Math.max(1, prev - 1))} aria-label="上一年"><Image className="icon icon-small" src={left} mode="aspectFit" /></View><Text className="field-title">{yearPicker}年</Text><View aria-role="button" className="round-button year-arrow" onClick={() => setYearPicker(prev => Math.min(9999, prev + 1))} aria-label="下一年"><Image className="icon icon-small" src={right} mode="aspectFit" /></View></View>
      <View className="month-grid">{months.map(value => <View key={value} aria-role="button" className={"month-cell " + (yearPicker === year && value === month ? "month-cell-selected" : "")} onClick={() => chooseMonth(value)}>{value}月</View>)}</View>
      <View className="modal-footer"><View aria-role="button" className="today-link" onClick={goToCurrentMonth}>回到本月</View><View aria-role="button" className="cancel-button" onClick={() => setYearModalOpen(false)}>取消</View></View>
    </View></View>}
    {leaveModalOpen && <View className="modal-backdrop" onClick={() => setLeaveModalOpen(false)}><View className="modal-card" onClick={e => e.stopPropagation()}>
      <View className="leave-heading"><View className="warning-icon"><Image className="icon" src={warning} mode="aspectFit" /></View><View className="leave-text"><Text className="field-title">有未保存的统计表内容</Text><Text className="body-copy">当前填写的主题或候选日期尚未生成统计表，返回首页将不会保留这些改动。</Text></View></View>
      <View className="leave-buttons"><ScheduleButton className="primary-button" onClick={() => { void submit() }}>保存并生成</ScheduleButton><View className="leave-secondary"><View aria-role="button" className="discard-button" onClick={() => { setLeaveModalOpen(false); void goHome() }}>放弃并返回</View><View aria-role="button" className="stay-button" onClick={() => setLeaveModalOpen(false)}>继续编辑</View></View></View>
    </View></View>}
  </View>
}
