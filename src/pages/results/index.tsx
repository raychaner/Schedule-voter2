import { useEffect, useMemo, useRef, useState } from "react"
import { View, Text, Image, ScrollView, type CommonEvent } from "@tarojs/components"
import Taro, { useDidShow, useLoad, useShareAppMessage } from "@tarojs/taro"
import { ScheduleButton, ScheduleHeader, ScheduleInput, ScheduleTextarea } from "../../components/schedule-ui"
import { CandidateCalendar } from "../../components/candidate-calendar"
import { ProfileAvatar, memberAvatarPath } from "../../components/profile-avatar"
import { backToHome, disableNativeLeaveAlert, navigationMetrics } from "../../services/platform/navigation"
import { listenForDateHold } from "../../services/platform/date-long-press"
import { polls, dataMode, isValidJoinCode } from "../../services/poll"
import { DATE_NOTE_LIMIT, PollConflictError, type DateAnswers, type DateNotes, type PollDetail } from "../../types/poll"
import { buildCalendar, currentMonth, formatDateChip, shiftMonth, spansYears, toggleDate, WEEKDAYS } from "../../utils/calendar"
import { getRecommendations, nextAnswer, ownAnswers, ownNotes, resultMonths, sameAnswers, summarizeDates, previewPolicy, statusLabel, type ResultMode, type ResultFilter, type DateSummary } from "../../utils/results"
import copyIcon from "../../assets/icons/copy-teal.svg"
import editIcon from "../../assets/icons/edit-teal.svg"
import editWhite from "../../assets/icons/edit-white.svg"
import checkWhite from "../../assets/icons/check-white.svg"
import checkGreen from "../../assets/icons/check-green.svg"
import shareWhite from "../../assets/icons/share-white.svg"
import shareTeal from "../../assets/icons/share-teal.svg"
import warning from "../../assets/icons/warning-amber.svg"
import left from "../../assets/icons/left-muted.svg"
import right from "../../assets/icons/chevron-muted.svg"
import "./index.css"

const avatarColors = ["#008378", "#855300", "#924628", "#00685f", "#3d4947", "#15803d"]
const filters: { key: ResultFilter; label: string }[] = [{ key: "all", label: "全部日期" }, { key: "free", label: "全员有空" }, { key: "tentative", label: "有人待定" }, { key: "busy", label: "有人不行" }, { key: "unanswered", label: "未回答" }]
const toast = (title: string) => { void Taro.showToast({ title, icon: "none" }).catch(() => {}) }

function DetailRows({ date, pollId }: { date: DateSummary; pollId: string }) {
  return <View className="detail-rows">{date.rows.length === 0 ? <View className="body-copy">暂无标注</View> : date.rows.map(row => <View className="detail-row" key={row.status}>
    <View className={"row-badge status-" + row.status}><View className={"tiny-dot dot-" + row.status} />{row.label}({row.count})</View>
    {row.people.map(person => <View className="detail-person" key={person.id}>
      <ProfileAvatar name={person.name} size={32} path={memberAvatarPath(pollId, person.id, person.avatarRevision)} />
      <Text className="person-name">{person.name}{person.note ? `（${person.note}）` : ""}</Text>
    </View>)}
  </View>)}</View>
}
function DateLabel({ date }: { date: DateSummary }) {
  return <View className="date-label"><Text className="section-title">{date.label}</Text>{!!date.tag && <Text className="date-tag">{date.tag}</Text>}</View>
}

function openPopoverAbove(key: string, event: CommonEvent) {
  try {
    const { windowHeight } = Taro.getWindowInfo()
    const touch = event as CommonEvent & { changedTouches?: { clientY: number }[] }
    const cell = Taro.getEnv() === Taro.ENV_TYPE.WEB && typeof document !== "undefined"
      ? document.getElementById("date-" + key)?.getBoundingClientRect()
      : undefined
    const y = cell?.top ?? touch.changedTouches?.[0]?.clientY ?? (event.detail as { y?: number } | undefined)?.y
    return typeof y === "number" && y > windowHeight * 0.58
  } catch {
    return false
  }
}

export default function ResultsPage() {
  const [id, setId] = useState("")
  const [inviteCode, setInviteCode] = useState("")
  const [poll, setPoll] = useState<PollDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [mode, setMode] = useState<ResultMode>("summary")
  const [filter, setFilter] = useState<ResultFilter>("all")
  const [draft, setDraft] = useState<DateAnswers>({})
  const [draftNotes, setDraftNotes] = useState<DateNotes>({})
  const [saving, setSaving] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [noteKey, setNoteKey] = useState("")
  const [noteText, setNoteText] = useState("")
  const [selected, setSelected] = useState("")
  const [monthChoice, setMonthChoice] = useState("")
  const [popover, setPopover] = useState<{ key: string; above: boolean } | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [editTitle, setEditTitle] = useState("")
  const [editNote, setEditNote] = useState("")
  const [editMonth, setEditMonth] = useState(currentMonth)
  const [editAdded, setEditAdded] = useState<string[]>([])
  const [editSaving, setEditSaving] = useState(false)
  const voteLock = useRef(false), editLock = useRef(false)
  const [conflict, setConflict] = useState("")
  const loadRequest = useRef(0)
  const longPressKey = useRef("")
  const scrollTarget = useRef<"top" | "recommendation" | "">("")
  const [metrics] = useState(navigationMetrics)
  // Compute committed statistics only when the actual poll changes. Draft
  // clicks never rebuild the member aggregation or publish unsaved changes.
  const summaries = useMemo(() => poll ? summarizeDates(poll) : [], [poll])
  const popoverDate = popover ? summaries.find(date => date.key === popover.key) : undefined
  const recommendation = useMemo(() => getRecommendations(summaries), [summaries])
  const months = useMemo(() => poll ? resultMonths(poll, summaries, mode, draft, draftNotes) : [], [poll, summaries, mode, draft, draftNotes])
  const selectedDate = poll?.candidateDates.includes(selected) ? selected : recommendation.dates[0]?.key ?? poll?.candidateDates[0] ?? ""
  const activeMonth = months.some(item => item.key === monthChoice) ? monthChoice : selectedDate.slice(0, 7)
  const visibleMonths = months.length <= 3 ? months : months.filter(item => item.key === activeMonth)
  const details = summaries.filter(date => filter === "all" || date.status === filter)
  const dirty = !!poll && (!sameAnswers(ownAnswers(poll), draft) || !sameAnswers(ownNotes(poll), draftNotes))
  const editDirty = editOpen && !!poll && (editTitle !== poll.title || editNote !== poll.note || editAdded.length > 0)
  const showYear = spansYears(poll?.candidateDates ?? [])
  const noteChips = mode === "vote" ? (poll?.candidateDates ?? []).filter(key => draft[key] || draftNotes[key]).sort().map(key => ({ key, label: formatDateChip(key, showYear), status: draft[key] ?? "unanswered", hasNote: !!draftNotes[key] })) : []
  const chosen = recommendation.dates.map(date => date.label).join("、")
  const maxFree = recommendation.dates[0]?.free ?? 0, total = recommendation.dates[0]?.total ?? 0
  const recommendationText = recommendation.kind === "all-free" ? chosen + " 全员 " + total + "/" + total + " 人均有空。" : recommendation.kind === "best-effort" ? chosen + " 有空 " + maxFree + "/" + total + " 人，供大家协商。" : poll?.submittedCount ? "暂无全员有空的日期，请结合标注情况协商时间。" : "暂无已提交的标注，邀请好友填写后即可查看推荐。"
  const recommendationBadge = recommendation.kind === "all-free" ? recommendation.dates.length + " 天全员有空" : recommendation.kind === "best-effort" ? recommendation.dates.length + " 天推荐" : "暂无推荐"
  const recommendationCopy = recommendation.dates.length ? [poll?.title, chosen, recommendation.kind === "all-free" ? "全员 " + total + "/" + total + " 人有空" : maxFree + "/" + total + " 人有空（推荐，非全员有空）"].join("\n") : ""
  const spanLabel = months.length ? months[0].key.replace("-", ".") + (months.length > 1 ? " – " + months[months.length - 1].key.replace("-", ".") : "") : ""
  const editCells = buildCalendar(editMonth.year, editMonth.month, editAdded).map(cell => ({ ...cell, locked: !!poll?.candidateDates.includes(cell.key) }))

  async function reload(pollId: string, silent = false, invite = "") {
    const request = ++loadRequest.current
    if (!silent) { setLoading(true); setLoadError(false) }
    try {
      const joined = !pollId && dataMode === "remote" && isValidJoinCode(invite) ? await polls.join(invite) : null
      const targetId = pollId || joined?.id
      const data = targetId ? await polls.getDetail(targetId) : null
      if (request !== loadRequest.current) return
      if (joined && data) setId(joined.id)
      setPoll(data); setDraft(data ? ownAnswers(data) : {}); setDraftNotes(data ? ownNotes(data) : {})
    } catch {
      if (request !== loadRequest.current) return
      if (silent) toast("加载最新统计失败，请重试")
      else setLoadError(true)
    } finally {
      if (request === loadRequest.current && !silent) setLoading(false)
    }
  }
  function refreshSummary() {
    if (id && !loading && !loadError && mode === "summary" && !editOpen && !popover && !editLock.current && !voteLock.current) void reload(id, true)
  }
  useLoad(options => {
    const invite = options.invite ?? ""
    const key = invite ? "" : options.id ?? ""
    setId(key)
    setInviteCode(invite)
    setMode(!invite && options.mode === "vote" ? "vote" : "summary")
    void reload(key, false, invite)
  })
  const nativeShare = dataMode === "remote" && Taro.getEnv() === Taro.ENV_TYPE.WEAPP && !!poll && isValidJoinCode(poll.code)
  useShareAppMessage(() => nativeShare && poll ? {
    title: "邀请你填写日程",
    path: "/pages/results/index?invite=" + encodeURIComponent(poll.code),
  } : { title: "哪天有空统计表", path: "/pages/home/index" })
  useDidShow(refreshSummary)
  useEffect(() => () => { ++loadRequest.current }, [])
  useEffect(() => {
    if (Taro.getEnv() !== Taro.ENV_TYPE.WEB || typeof document === "undefined") return
    function onVisibility() { if (!document.hidden) refreshSummary() }
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [id, loading, loadError, mode, editOpen, popover])
  useEffect(() => {
    if (Taro.getEnv() !== Taro.ENV_TYPE.WEAPP) return
    try {
      const result = dirty || editDirty
        ? Taro.enableAlertBeforeUnload({ message: "尚有未保存的修改，确定返回？" })
        : Taro.disableAlertBeforeUnload({})
      void Promise.resolve(result).catch(() => {})
    } catch { /* older runtime */ }
  }, [dirty, editDirty])
  useEffect(() => {
    const target = scrollTarget.current
    if (!target) return
    scrollTarget.current = ""
    Taro.nextTick(() => {
      if (target === "top") void Taro.pageScrollTo({ scrollTop: 0, duration: 0 })
      else void Taro.pageScrollTo({ selector: "#recommendation-card", offsetTop: -(metrics.statusBarHeight + metrics.navHeight + 8), duration: 0 })
    })
  }, [mode, metrics])
  const webPointer = Taro.getEnv() === Taro.ENV_TYPE.WEB && typeof document !== "undefined"
  const openNote = useRef(openDateNote)
  openNote.current = openDateNote
  useEffect(() => {
    if (mode === "vote" && webPointer) return listenForDateHold(key => openNote.current(key))
  }, [mode, webPointer])
  function pickDate(key: string) { setSelected(key); setMonthChoice(key.slice(0, 7)) }
  function tapDate(key: string, event: CommonEvent) {
    if (longPressKey.current === key) { longPressKey.current = ""; return }
    if (!poll?.candidateDates.includes(key) || voteLock.current || noteKey) return
    pickDate(key)
    if (mode === "vote") {
      setDraft(previous => ({ ...previous, [key]: nextAnswer(previous[key]) }))
    } else {
      event.stopPropagation()
      ++loadRequest.current
      if (popover?.key !== key) setPopover({ key, above: openPopoverAbove(key, event) })
    }
  }
  function openDateNote(key: string, fromLongPress = false) {
    if (mode !== "vote" || voteLock.current || noteKey || !poll?.candidateDates.includes(key)) return
    if (fromLongPress) longPressKey.current = key
    setNoteKey(key); setNoteText(draftNotes[key] ?? "")
  }
  function inputDateNote(value: string) {
    if (!noteKey || voteLock.current) return
    const text = value.slice(0, DATE_NOTE_LIMIT); setNoteText(text)
    setDraftNotes(previous => { const next = { ...previous }; if (text.trim()) next[noteKey] = text.trim(); else delete next[noteKey]; return next })
  }
  function closeDateNote() { setNoteKey(""); setNoteText("") }
  function returnToSummary(data: PollDetail) {
    setPoll(data); setDraft(ownAnswers(data)); setDraftNotes(ownNotes(data)); closeDateNote()
    setConflict(""); setMode("summary"); setFilter("all"); setLeaveOpen(false); longPressKey.current = ""; scrollTarget.current = "recommendation"
  }
  async function saveVote() {
    if (!poll || voteLock.current) return
    voteLock.current = true; setSaving(true); setLeaveOpen(false)
    try {
      const updated = dirty
        ? await polls.saveAnswers(poll.id, draft, draftNotes, poll.answerVersion)
        : await polls.getDetail(poll.id)
      if (!updated) throw new Error("未找到统计表")
      returnToSummary(updated); toast("已返回统计")
    } catch (error) {
      if (error instanceof PollConflictError) setConflict("另一页面已保存答卷。本页草稿仍在。返回并选择放弃草稿，可查看已保存的答卷。")
      else toast("保存失败，标注已保留，请重试")
    }
    finally { voteLock.current = false; setSaving(false) }
  }
  async function removeAnswer() {
    if (!poll?.myAnswerSubmitted || voteLock.current || editLock.current) return
    voteLock.current = true
    try {
      const choice = await Taro.showModal({
        title: "移除我的答卷？",
        content: "你在这张表的日期标注和逐日备注将全部删除，你也将从已填写人数中移除。此操作无法撤销，你仍可重新填写。",
        confirmText: "确认移除",
        confirmColor: "#a52d22",
      })
      if (!choice.confirm) return
      setSaving(true)
      ++loadRequest.current
      const updated = await polls.saveAnswers(poll.id, {}, {}, poll.answerVersion)
      returnToSummary(updated)
      toast("已移除你的答卷")
    } catch (error) {
      if (error instanceof PollConflictError) {
        await reload(poll.id, true)
        toast("答卷已更新，请查看后重新确认")
      } else toast("移除失败，请重试")
    } finally { voteLock.current = false; setSaving(false) }
  }
  function primaryAction() {
    if (!poll || voteLock.current) return
    if (mode === "vote") { void saveVote(); return }
    ++loadRequest.current
    setMode("vote"); setDraft(ownAnswers(poll)); setDraftNotes(ownNotes(poll)); setFilter("all"); setPopover(null); longPressKey.current = ""; scrollTarget.current = "top"
  }
  async function goHome() {
    await disableNativeLeaveAlert()
    try { await backToHome() } catch { toast("返回失败，请重试") }
  }
  function requestBack() {
    if (voteLock.current || editLock.current) return
    if (noteKey) { closeDateNote(); return }
    if (popover) { setPopover(null); return }
    if (editOpen) { void closeEdit(); return }
    if (mode === "vote" && poll) { if (dirty) setLeaveOpen(true); else void discardVote(); return }
    void goHome()
  }
  async function discardVote() {
    if (!poll || voteLock.current) return
    voteLock.current = true; setSaving(true)
    try {
      const latest = await polls.getDetail(poll.id)
      if (!latest) throw new Error("未找到统计表")
      returnToSummary(latest)
    } catch { toast("加载最新统计失败，草稿已保留") }
    finally { voteLock.current = false; setSaving(false) }
  }
  async function copy(data: string) { if (!data) return; try { await Taro.setClipboardData({ data }) } catch { toast("复制失败，请重试") } }
  async function sharePreview() {
    try {
      if (dataMode === "remote" && poll) {
        const result = await Taro.showModal({ title: "邀请好友填写", content: `把 6 位编号 ${poll.code} 发给好友：好友在首页点「口令加入」输入编号即可一起填写。同一统计表的成员可互相查看昵称和逐日标注。`, confirmText: "复制编号", cancelText: "关闭" })
        if (result.confirm && poll) void copy(poll.code)
        return
      }
      const result = await Taro.showModal({ title: "本地分享演示", content: "当前统计表及标注仅保存在本机，尚不能邀请其他设备的好友填写。正式分享将在真实后端接入后验证。", confirmText: "复制编号" })
      if (result.confirm && poll) void copy(poll.code)
    } catch { toast("打开分享提示失败，请重试") }
  }
  const shareProps = nativeShare ? { openType: "share" as const } : { onClick: () => { void sharePreview() } }
  function openEdit() {
    if (!poll?.createdByMe || mode !== "summary" || voteLock.current) return
    ++loadRequest.current
    const first = poll.candidateDates[0]
    setEditTitle(poll.title); setEditNote(poll.note); setEditAdded([])
    setEditMonth(first ? { year: Number(first.slice(0, 4)), month: Number(first.slice(5, 7)) } : currentMonth()); setEditOpen(true)
  }
  async function closeEdit() {
    if (editLock.current) return
    editLock.current = true
    try {
      if (editDirty) {
        const result = await Taro.showModal({ title: "放弃修改？", content: "未保存的统计表修改将不会保留。", confirmText: "放弃修改" })
        if (!result.confirm) return
      }
      if (poll) {
        const latest = await polls.getDetail(poll.id)
        if (!latest) throw new Error("未找到统计表")
        setPoll(latest); setDraft(ownAnswers(latest)); setDraftNotes(ownNotes(latest))
      }
      setEditOpen(false); setConflict("")
    } catch { toast("加载最新统计失败，输入已保留") }
    finally { editLock.current = false }
  }
  async function saveEdit() {
    if (!poll?.createdByMe || editLock.current) return
    if (!editTitle.trim()) { toast("请填写统计表主题"); return }
    editLock.current = true; setEditSaving(true)
    try {
      const updated = await polls.edit(poll.id, { title: editTitle, note: editNote, addedDates: editAdded }, poll.editVersion)
      setPoll(updated); setDraft(ownAnswers(updated)); setDraftNotes(ownNotes(updated)); setEditOpen(false)
      void Taro.showToast({ title: "已保存修改", icon: "success" })
    } catch (error) {
      if (error instanceof PollConflictError) setConflict("另一页面已修改统计表。本页输入仍在。取消本次编辑后，可查看最新版本。")
      else toast("修改失败，已保留输入，请重试")
    }
    finally { editLock.current = false; setEditSaving(false) }
  }
  const actionText = saving ? "正在保存…" : mode === "vote" ? "完成并返回统计" : "去标注我的时间"
  const actionIcon = mode === "vote" ? checkWhite : editWhite
  return <View className={"schedule-page results-page" + (mode === "vote" && conflict ? " vote-conflict" : "")} onClick={popover ? () => setPopover(null) : undefined}>
    <ScheduleHeader title={mode === "vote" ? "标注我的时间" : "哪天有空统计表"} backLabel={mode === "vote" ? "返回统计" : "返回首页"} onBack={requestBack} />
    {loading || loadError || !poll ? <View className="state-page"><Text>{loading ? "正在加载…" : loadError ? "加载失败" : inviteCode ? "邀请无效或统计表已不存在" : "未找到统计表"}</Text>{loadError && <ScheduleButton className="primary-button" onClick={() => { void reload(id, false, inviteCode) }}>重试</ScheduleButton>}{!loading && <ScheduleButton className="secondary-button" onClick={requestBack}>返回首页</ScheduleButton>}</View> : <>
      <View className="results-main">
        {mode === "summary" && <>
          <View className="overview">
            <View className="title-row"><Text className="poll-title serif">{poll.title}</Text><Text className="demo-tag">{poll.isDemo ? "演示数据" : dataMode === "remote" ? "云端记录" : "本地记录"}</Text></View>
            <View className="byline"><Text>由</Text><ProfileAvatar name={poll.creator} size={32} path={poll.creatorAvatar && memberAvatarPath(poll.id, poll.creatorAvatar.memberId, poll.creatorAvatar.revision)} /><Text><Text className="creator">{poll.creator}</Text> 发起 · <Text className="mono">{poll.submittedCount}</Text> 人已填写</Text></View>
            {!!poll.note && <Text className="note">备注：{poll.note}</Text>}
            <View className="code-row"><Text className="code-chip mono">编号 {poll.code}</Text><View className="copy-chip" aria-role="button" onClick={() => { void copy(poll.code) }}><Image className="tiny-icon" src={copyIcon} mode="aspectFit" />复制</View></View>
            {previewPolicy.showMemberAnswers && poll.members.length > 0 && <ScrollView className="members-scroll" scrollX showScrollbar={false}><View className="members-list">{poll.members.map((member, i) => <View className="member-chip" key={member.id}><ProfileAvatar name={member.name} className="member-avatar" background={avatarColors[i % avatarColors.length]} path={memberAvatarPath(poll.id, member.id, member.avatarRevision)} /><Text>{member.name}</Text></View>)}</View></ScrollView>}
            {poll.createdByMe && <View className="wide-action edit-action" aria-role="button" onClick={openEdit}><Image className="icon" src={editIcon} mode="aspectFit" />编辑统计表 · 修改备注或新增日期</View>}
            <ScheduleButton className="wide-action share-action" {...shareProps}><Image className="icon" src={shareWhite} mode="aspectFit" />转发到微信群 · 邀请好友填写</ScheduleButton>
          </View>
          <View id="recommendation-card" className="sheet recommendation">
            <View className="recommendation-heading"><View className="recommendation-title"><Image className="icon" src={checkGreen} mode="aspectFit" /><Text>最佳推荐日期</Text></View><Text className={"recommendation-badge mono status-" + (recommendation.kind === "all-free" ? "free" : recommendation.kind === "best-effort" ? "tentative" : "unanswered")}>{recommendationBadge}</Text></View>
            <Text className="body-copy">{recommendationText}</Text><View className="recommendation-footer"><Text>点击下方日期可查看成员详情</Text>{!!recommendationCopy && <View className="link-action" aria-role="button" onClick={() => { void copy(recommendationCopy) }}><Image className="tiny-icon" src={copyIcon} mode="aspectFit" />复制推荐</View>}</View>
          </View>
        </>}
        <View id="vote-entry" className={"vote-entry " + (mode === "vote" ? "vote-entry-active" : "")}><ScheduleButton className="primary-button vote-main" onClick={primaryAction} disabled={saving}><Image className="icon" src={actionIcon} mode="aspectFit" />{actionText}</ScheduleButton></View>
        <View id="calendar-card" className={"sheet calendar-card " + (mode === "vote" ? "calendar-vote" : "")}>
          <View className="calendar-heading"><Text className="calendar-title serif">{mode === "vote" ? "我的日历" : "投票日历"}</Text><Text className="span-badge mono">{spanLabel}</Text></View>
          {mode === "vote" && <View className="vote-instructions"><View className="vote-instruction-heading"><Text className="body-copy">点选日期切换可用状态</Text><View className="link-action" aria-role="button" onClick={() => { if (!voteLock.current) { setDraft({}); setDraftNotes({}) } }}>清空重标</View></View><Text className="small-text">有空 → 待定 → 不行，循环切换；长按日期添加备注</Text><Text className={"small-text " + (dirty ? "unsaved-hint" : "")}>{dirty ? "标注尚未保存，点击「完成并返回统计」提交。" : "未点击的日期保持原有标注；空白表示未标注。"}</Text></View>}
          {months.length > 3 && <ScrollView className="months-scroll" scrollX showScrollbar={false}><View className="month-tabs">{months.map(month => <View key={month.key} className={"month-tab " + (month.key === activeMonth ? "month-active" : "")} aria-role="button" onClick={() => setMonthChoice(month.key)}>{month.title}</View>)}</View></ScrollView>}
          <View className="legend-bar">{(["free", "tentative", "busy"] as const).map((status, i) => <View className="legend-item" key={status}><View className={"dot dot-" + status} />{(mode === "vote" ? ["我有空", "我待定", "我不行"] : ["全员有空", "有人待定", "有人不行"])[i]}</View>)}</View>
          <View className="weekday-grid">{WEEKDAYS.map(day => <Text className="weekday" key={day}>{day}</Text>)}</View>
          {visibleMonths.map(month => {
            const anchor = popoverDate && mode === "summary" ? month.cells.findIndex(cell => cell.key === popoverDate.key) : -1
            const row = Math.floor(anchor / 7) + 1
            return <View className="month-block" key={month.key}>
              <View className="month-heading"><Text className="section-title">{month.title}</Text><Text className="small-text mono">{month.count} 天可选</Text></View>
              <View className="date-grid">
                {month.cells.map(cell => cell.empty ? <View key={cell.key} className="cell-empty" /> : !cell.candidate ? <View key={cell.key} className="cell-disabled mono">{cell.day}</View> : <View key={cell.key} id={"date-" + cell.key} className={"date-cell status-" + cell.status + (selectedDate === cell.key ? " cell-selected" : "")} aria-role="button" aria-label={cell.label + " " + cell.subLabel + (cell.hasNote ? " 有备注" : "")} onTouchStart={() => { longPressKey.current = "" }} onClick={event => tapDate(cell.key, event)} onLongPress={webPointer ? undefined : () => openDateNote(cell.key, true)} hoverClass="pressed">{cell.hasNote && <Image className="cell-note-icon" src={editIcon} mode="aspectFit" />}<Text className="cell-number mono">{cell.day}</Text><View className="cell-sub"><View className={"tiny-dot dot-" + cell.status} /><Text className="mono">{cell.subLabel}</Text></View></View>)}
                {anchor >= 0 && popoverDate && <View
                  className={"date-popover-card " + (popover?.above ? "date-popover-above" : "date-popover-below")}
                  style={{ gridRow: row + " / span 1" }}
                  onClick={event => event.stopPropagation()}
                >
                  <View className="popover-heading"><DateLabel date={popoverDate} /></View>
                  <Text className={"popover-summary status-" + popoverDate.status}>{popoverDate.badge}</Text>
                  <DetailRows date={popoverDate} pollId={poll.id} />
                </View>}
              </View>
            </View>
          })}
          {mode === "vote" && <View className="note-chip-section"><Text className="field-label">已标注／备注日期 · 点击小笔编辑备注</Text>{!noteChips.length ? <Text className="small-text">标注日期后将在这里显示</Text> : <View className="note-chip-list">{noteChips.map(item => <View key={item.key} className={"note-chip status-" + item.status + (item.hasNote ? " note-chip-filled" : "")} aria-role="button" aria-label={item.label + " " + statusLabel[item.status] + (item.hasNote ? " 编辑备注" : " 添加备注")} onClick={() => openDateNote(item.key)}><View className={"tiny-dot dot-" + item.status} /><Text>{item.label}</Text><Image className="note-chip-pen" src={editIcon} mode="aspectFit" /></View>)}</View>}</View>}
        </View>
        {mode === "summary" && <View className="details-section"><View className="details-heading"><Text className="section-title">每个日期的详情</Text><Text className="small-text mono">共 {details.length} 天</Text></View>
          <ScrollView className="filters-scroll" scrollX showScrollbar={false}><View className="filters">{filters.map(item => <View key={item.key} className={"filter " + (item.key === filter ? "filter-selected" : "")} aria-role="button" onClick={() => setFilter(item.key)}>{item.key !== "all" && <View className={"tiny-dot dot-" + item.key} />}{item.label}</View>)}</View></ScrollView>
          {!details.length && <View className="empty-details">暂无符合筛选条件的日期</View>}
          {details.map(date => <View key={date.key} id={"detail-" + date.key} className={"sheet date-detail " + (date.key === selectedDate ? "detail-selected" : "")} aria-role="button" onClick={() => pickDate(date.key)}><View className="detail-heading"><DateLabel date={date} /><Text className={"detail-badge status-" + date.status}>{date.badge}</Text></View><DetailRows date={date} pollId={poll.id} /></View>)}
        </View>}
        {mode === "summary" && poll.myAnswerSubmitted && <ScheduleButton className="remove-answer" disabled={saving} onClick={() => { void removeAnswer() }}>移除我的答卷</ScheduleButton>}
      </View>
      <View className={"bottom-action " + (mode === "vote" ? "bottom-vote" : "")}>{mode === "vote" && !!conflict && <View className="save-conflict" role="alert">{conflict}</View>}{mode === "summary" && <ScheduleButton className="secondary-button footer-share" {...shareProps}><Image className="icon" src={shareTeal} mode="aspectFit" />分享到微信群</ScheduleButton>}<ScheduleButton className="primary-button footer-primary" disabled={saving} onClick={primaryAction}><Image className="icon" src={actionIcon} mode="aspectFit" />{actionText}</ScheduleButton></View>
    </>}
    {mode === "vote" && !!noteKey && <View className="note-popover-layer"><View className="note-popover-backdrop" onClick={closeDateNote} catchMove /><View className="note-popover-card" onClick={e => e.stopPropagation()}><Text className="section-title">{formatDateChip(noteKey, showYear)} · 备注</Text><ScheduleTextarea className="date-note-input" value={noteText} maxlength={DATE_NOTE_LIMIT} placeholder="例如：晚上7点后有空" onInput={e => inputDateNote(e.detail.value)} cursorSpacing={16} showConfirmBar={false} />{!draft[noteKey] && <Text className="small-text">此日尚未标注，备注不会改变可用状态。</Text>}<View className="note-popover-footer"><Text>点击窗外暂存，完成标注时提交</Text><Text className="mono">{noteText.length}/{DATE_NOTE_LIMIT}</Text></View></View></View>}
    {leaveOpen && <View className="modal-backdrop" onClick={() => setLeaveOpen(false)}><View className="modal-card" onClick={e => e.stopPropagation()}><View className="leave-heading"><View className="warning-icon"><Image className="icon" src={warning} mode="aspectFit" /></View><View className="leave-text"><Text className="section-title">有未保存的日程标注</Text><Text className="body-copy">返回统计前，要保存本次标注吗？放弃将恢复上次保存的标注。</Text></View></View><ScheduleButton className="primary-button" disabled={saving} onClick={() => { void saveVote() }}>保存并返回</ScheduleButton><View className="leave-secondary"><View className="discard-button" aria-role="button" onClick={() => { void discardVote() }}>放弃并返回</View><View className="stay-button" aria-role="button" onClick={() => setLeaveOpen(false)}>继续标注</View></View></View></View>}
    {editOpen && <View className="modal-backdrop" onClick={() => { void closeEdit() }}><View className="modal-card edit-modal" onClick={e => e.stopPropagation()}><View className="modal-title-row"><Text className="section-title">编辑统计表</Text><View className="modal-close" aria-role="button" onClick={() => { void closeEdit() }}>×</View></View>
      <ScrollView scrollY className="edit-scroll"><View className="edit-body"><View className="field"><Text className="field-label">活动或会议主题</Text><ScheduleInput className="form-input" value={editTitle} maxlength={32} placeholder="请输入统计表主题" disabled={editSaving} onInput={e => setEditTitle(e.detail.value.slice(0, 32))} /></View><View className="field"><Text className="field-label">补充说明（选填）</Text><ScheduleInput className="form-input" value={editNote} maxlength={60} placeholder="时间段、地点偏好或提醒事项" disabled={editSaving} onInput={e => setEditNote(e.detail.value.slice(0, 60))} /></View>
        <View className="edit-heading"><View><Text className="section-title">新增候选日期</Text><Text className="field-label">已有候选日期不可取消</Text></View><Text className="span-badge mono">新增 {editAdded.length} 天</Text></View><View className="month-navigation"><View className="round-button" aria-role="button" onClick={() => setEditMonth(prev => shiftMonth(prev.year, prev.month, -1))}><Image className="icon" src={left} mode="aspectFit" /></View><Text className="section-title">{editMonth.year}年{editMonth.month}月</Text><View className="round-button" aria-role="button" onClick={() => setEditMonth(prev => shiftMonth(prev.year, prev.month, 1))}><Image className="icon" src={right} mode="aspectFit" /></View></View>
        <CandidateCalendar cells={editCells} disabled={editSaving} onToggle={key => { if (!editLock.current && !poll?.candidateDates.includes(key)) setEditAdded(previous => toggleDate(previous, key)) }} /><Text className="field-label">灰色为已有日期，深绿色为本次新增。</Text>
      </View></ScrollView>{!!conflict && <View className="body-copy edit-conflict" role="alert">{conflict}</View>}<View className="leave-secondary"><View className="stay-button" aria-role="button" onClick={() => { void closeEdit() }}>取消</View><ScheduleButton className="primary-button edit-submit" disabled={editSaving} onClick={() => { void saveEdit() }}>{editSaving ? "保存中…" : "保存修改"}</ScheduleButton></View></View></View>}
  </View>
}
