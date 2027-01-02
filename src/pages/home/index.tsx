import { useEffect, useRef, useState } from "react"
import { Checkbox, CheckboxGroup, View, Text, Image, Form, ScrollView } from "@tarojs/components"
import { Label } from "@/components/ui/label"
import Taro, { useDidShow } from "@tarojs/taro"
import { ScheduleButton, ScheduleInput, ScheduleHeader } from "../../components/schedule-ui"
import { PollCard } from "../../components/poll-card"
import { ProfileAvatar } from "../../components/profile-avatar"
import { ReleaseConfigError } from "../../components/release-config-error"
import { home, polls, identity, isValidJoinCode, dataMode, releaseDemoBlocked } from "../../services/poll"
import { chooseAvatarUpload, readAvatarUpload } from "../../services/platform/wechat-avatar"
import { openWechatPrivacy, requireWechatPrivacy } from "../../services/platform/wechat-privacy"
import { profileCounts } from "../../utils/home"
import type { PollListItem } from "../../types/poll"
import add from "../../assets/icons/add-white.svg"
import qr from "../../assets/icons/qr-teal.svg"
import personTeal from "../../assets/icons/person-teal.svg"
import personMuted from "../../assets/icons/person-muted.svg"
import calendarTeal from "../../assets/icons/calendar-teal.svg"
import calendarMuted from "../../assets/icons/calendar-muted.svg"
import chat from "../../assets/icons/chat-white.svg"
import badge from "../../assets/icons/badge-teal.svg"
import info from "../../assets/icons/info-teal.svg"
import chevron from "../../assets/icons/chevron-muted.svg"
import { policies, type PolicyKey } from "./policies"
import { ProfileSetup } from "./profile-setup"
import "./index.css"

export default function HomePage() {
  return releaseDemoBlocked ? <ReleaseConfigError /> : <HomePageContent />
}

function HomePageContent() {
  const [cachedHome] = useState(() => home.getCachedHome?.())
  const [tab, setTab] = useState<"polls" | "profile">("polls")
  const [items, setItems] = useState<PollListItem[]>(cachedHome?.polls ?? [])
  const [hasSnapshot, setHasSnapshot] = useState(!!cachedHome)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [nickname, setNickname] = useState(cachedHome?.profile.nickname ?? "临时访客")
  const [joinOpen, setJoinOpen] = useState(false)
  const [joinCode, setJoinCode] = useState("")
  const [joinError, setJoinError] = useState("")
  const [joining, setJoining] = useState(false)
  const joinLock = useRef(false)
  const [wechatSignedIn, setWechatSignedIn] = useState(cachedHome?.profile.wechatLinked === true)
  const [avatarRevision, setAvatarRevision] = useState<string | null>(cachedHome?.profile.avatarRevision ?? null)
  const [savingAvatar, setSavingAvatar] = useState(false)
  const avatarLock = useRef(false)
  const [changingSession, setChangingSession] = useState(false)
  const sessionLock = useRef(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [loginError, setLoginError] = useState("")
  const [policy, setPolicy] = useState<PolicyKey | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const pendingSetup = useRef<string | null>(null)
  const canLogin = dataMode === "remote" && Taro.getEnv() === Taro.ENV_TYPE.WEAPP
  const canSetAvatar = canLogin && wechatSignedIn && !!identity.updateAvatar
  const canChooseAvatar = canSetAvatar && Taro.canIUse("button.open-type.chooseAvatar")
  const canFillWechatNickname = canLogin && wechatSignedIn && Taro.canIUse("input.type.nickname")
  const avatarPath = wechatSignedIn && avatarRevision ? `/api/profile/avatar?v=${encodeURIComponent(avatarRevision)}` : ""
  const signedIn = wechatSignedIn
  const [nicknameOpen, setNicknameOpen] = useState(false)
  const [nicknameDraft, setNicknameDraft] = useState("")
  const [nicknameError, setNicknameError] = useState("")
  const [renaming, setRenaming] = useState(false)
  const renameLock = useRef(false)
  const listRequest = useRef(0)
  const sessionRevision = useRef(0)
  const stats = profileCounts(items)

  useEffect(() => () => { ++listRequest.current }, [])
  useEffect(() => home.onSessionExpired?.(() => {
    ++sessionRevision.current
    clearHome()
    setJoinOpen(false); setNicknameOpen(false); setNicknameDraft("")
    setAgreementOpen(false); setAcceptedTerms(false); setLoginError("")
    setLoadError(true)
  }), [])
  async function reloadPolls() {
    const request = ++listRequest.current
    setLoading(true); setLoadError(false)
    try {
      const { profile, polls: all } = await home.getHome(() => {
        if (request === listRequest.current) clearHome()
      })
      if (request !== listRequest.current) return
      setLoadError(false)
      setItems(all)
      setHasSnapshot(true)
      showProfileSession(profile.wechatLinked === true, profile.avatarRevision)
      if (!renameLock.current) setNickname(profile.nickname)
      const checkId = pendingSetup.current
      pendingSetup.current = null
      if (checkId && checkId === profile.id && profile.wechatLinked &&
        (!profile.avatarRevision || profile.nickname === "临时访客")) setSetupOpen(true)
    } catch {
      if (request === listRequest.current) setLoadError(true)
    } finally { if (request === listRequest.current) setLoading(false) }
  }
  function showProfileSession(linked: boolean, revision?: string) {
    setWechatSignedIn(linked)
    if (!avatarLock.current) setAvatarRevision(linked ? revision ?? null : null)
  }
  function clearHome() {
    pendingSetup.current = null
    setHasSnapshot(false); setItems([])
    setWechatSignedIn(false); setAvatarRevision(null); setNickname("临时访客"); setSetupOpen(false)
  }
  useDidShow(() => { void reloadPolls() })
  async function openPoll(id: string) {
    try { await Taro.navigateTo({ url: "/pages/results/index?id=" + encodeURIComponent(id) }) }
    catch { void Taro.showToast({ title: "打开失败，请重试", icon: "none" }) }
  }
  function openJoin() { setJoinOpen(true); setJoinCode(""); setJoinError("") }
  function closeJoin() { if (!joinLock.current) { setJoinOpen(false); setJoinError("") } }
  async function confirmJoin() {
    if (joinLock.current) return
    if (!isValidJoinCode(joinCode.trim())) { setJoinError("请输入 6 位数字编号"); return }
    joinLock.current = true; setJoining(true); setJoinError("")
    try {
      const poll = await polls.join(joinCode.trim())
      if (!poll) { setJoinError(dataMode === "remote" ? "未找到该编号的统计表，请确认编号" : "未找到本机统计表，请确认编号"); return }
      const opening = poll.openingKey ? "&opening=" + encodeURIComponent(poll.openingKey) : ""
      try {
        await Taro.navigateTo({ url: "/pages/results/index?id=" + encodeURIComponent(poll.id) + opening })
        setJoinOpen(false); setJoinCode("")
      } catch {
        if (poll.openingKey) polls.discardOpeningDetail?.(poll.openingKey)
        setJoinError("已加入，但打开失败，请重试"); void reloadPolls()
      }
    } catch { setJoinError("加入失败，请重试") }
    finally { joinLock.current = false; setJoining(false) }
  }
  async function showPrivacyPolicy() {
    if (canLogin) {
      try { await openWechatPrivacy(); return } catch { /* Show the in-app summary when the official page is unavailable. */ }
    }
    setPolicy("privacy")
  }
  function startLogin() {
    if (!canLogin || sessionLock.current) return
    if (!acceptedTerms) {
      setLoginError(""); setAgreementOpen(true)
      return
    }
    continueLogin()
  }
  function acceptLoginAgreement() {
    if (!canLogin || !agreementOpen || sessionLock.current) return
    setAcceptedTerms(true); setAgreementOpen(false)
    continueLogin()
  }
  function continueLogin() {
    if (canLogin) void loginWechat()
  }
  async function loginWechat() {
    if (!canLogin || sessionLock.current || renameLock.current) return
    const link = identity.linkWechat
    if (!link) { setLoginError("微信登录服务暂不可用"); return }
    sessionLock.current = true; setChangingSession(true); setLoginError("")
    try {
      await requireWechatPrivacy()
      const { code } = await Taro.login()
      if (typeof code !== "string" || !code.trim()) throw new Error("未获取微信登录凭证，请重试")
      const result = await link(code)
      if (result.status !== "linked" || result.profile?.wechatLinked !== true) throw new Error("微信身份验证未完成，请重试")
      ++listRequest.current
      clearHome()
      showProfileSession(true, result.profile.avatarRevision); setNickname(result.profile.nickname)
      const revision = sessionRevision.current
      if (result.conflictCount > 0) await reviewWechatMerge(result.conflictCount)
      if (revision !== sessionRevision.current) return
      if (result.firstLogin) setSetupOpen(true)
      else pendingSetup.current = result.profile.id
      await reloadPolls()
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "微信登录失败，请重试")
    } finally { sessionLock.current = false; setChangingSession(false) }
  }
  async function reviewWechatMerge(conflictCount: number) {
    if (!identity.resolveWechatMerge) return
    const choice = await Taro.showActionSheet({
      itemList: ["保留最新答卷", "冲突项改用微信答卷", "冲突项改用游客答卷"],
      alertText: `${conflictCount} 张表已按最新答卷合并`,
    }).catch(() => null)
    const preference = choice?.tapIndex === 1 ? "wechat" : choice?.tapIndex === 2 ? "guest" : "latest"
    try {
      const result = await identity.resolveWechatMerge(preference)
      if (preference !== "latest" && result.status !== "resolved") {
        void Taro.showToast({ title: result.status === "stale" ? "答卷已更新，请到统计表修改" : "合并选择已失效，请到统计表修改", icon: "none" })
      }
    } catch {
      if (preference !== "latest") void Taro.showToast({ title: "未能确认更正，请查看统计表", icon: "none" })
    }
  }
  async function logoutWechat() {
    if (!identity.logoutWechat || sessionLock.current || renameLock.current || avatarLock.current) return
    sessionLock.current = true; setChangingSession(true)
    try {
      await identity.logoutWechat()
      ++listRequest.current
      clearHome()
      setAcceptedTerms(false); setLoginError("")
      await reloadPolls()
    } catch { void Taro.showToast({ title: "退出失败，请重试", icon: "none" }) }
    finally { sessionLock.current = false; setChangingSession(false) }
  }
  async function updateAvatar(select: () => Promise<string | null | undefined>) {
    if (!canSetAvatar || !identity.updateAvatar || sessionLock.current || avatarLock.current) return
    avatarLock.current = true; setSavingAvatar(true)
    try {
      const file = await select()
      if (file === undefined) return
      const { avatarRevision: revision } = await identity.updateAvatar(file === null ? null : await readAvatarUpload(file))
      setAvatarRevision(revision)
      void reloadPolls()
    } catch (error) { void Taro.showToast({ title: error instanceof Error ? error.message : "头像保存失败，请重试", icon: "none" }) }
    finally { avatarLock.current = false; setSavingAvatar(false) }
  }
  function editNickname() {
    if (sessionLock.current) return
    setNicknameDraft(nickname); setNicknameError(""); setNicknameOpen(true)
  }
  async function saveNickname(value: unknown) {
    if (renameLock.current || sessionLock.current) return
    const name = typeof value === "string" ? value.trim() : ""
    if (!name || name.length > 20) { setNicknameError("昵称须为 1–20 个字符"); return }
    renameLock.current = true; setRenaming(true)
    try {
      const profile = await identity.rename(name)
      setNickname(profile.nickname); setNicknameOpen(false)
      void reloadPolls()
      void Taro.showToast({ title: "昵称已保存", icon: "success" })
    } catch { setNicknameError("保存失败，请重试") }
    finally { renameLock.current = false; setRenaming(false) }
  }
  function closeNickname() { if (!renameLock.current) setNicknameOpen(false) }
  const loadingStatus = <View className="home-status" role="status"><View className="home-spinner" /><Text>{hasSnapshot ? "正在加载最新内容…" : "正在加载…"}</Text></View>
  const errorStatus = <View className="home-status home-retry" aria-role="button" onClick={() => { void reloadPolls() }}><Text>{hasSnapshot ? "更新失败，显示上次内容。点击重试" : "加载失败，点击重试"}</Text></View>
  const refreshStatus = loading ? loadingStatus : loadError ? errorStatus : null
  const agreementLinks = <><Text className="policy-link terms-link" aria-role="button" onClick={() => setPolicy("terms")}>《用户协议》</Text><Text>和</Text><Text className="policy-link privacy-link" aria-role="button" onClick={() => setPolicy("privacy")}>《隐私政策》</Text></>
  const nicknameFields = <>
    <View className="modal-heading"><Text>修改标注显示昵称</Text><View className="modal-close" onClick={closeNickname}>×</View></View>
    <View className="join-field">
      <ScheduleInput className="code-input nickname-input" name="nickname" type={canFillWechatNickname ? "nickname" : "text"} maxlength={20} value={nicknameDraft} placeholder="请输入 1–20 个字符的昵称" onInput={e => { setNicknameDraft(e.detail.value); setNicknameError("") }} confirmType="done" onConfirm={canFillWechatNickname ? undefined : () => { void saveNickname(nicknameDraft) }} disabled={renaming} />
      {nicknameError ? <Text className="join-error">{nicknameError}</Text> : dataMode === "remote" && <Text className="small-text">{canFillWechatNickname ? "可选用微信昵称或手动填写，保存后同一统计表成员可见。" : "昵称和逐日标注将展示给同一统计表的其他参与者"}</Text>}
    </View>
    <View className="modal-actions"><ScheduleButton className="cancel-button" disabled={renaming} onClick={closeNickname}>取消</ScheduleButton><ScheduleButton className="confirm-button" disabled={renaming} formType={canFillWechatNickname ? "submit" : undefined} onClick={canFillWechatNickname ? undefined : () => { void saveNickname(nicknameDraft) }}>保存</ScheduleButton></View>
  </>
  return <View className="schedule-page home">
    <ScheduleHeader title="哪天有空统计表" />
    {tab === "polls" ? <View className="main">
      <View className="hero sheet">
        <View className="hero-heading"><Text className="hero-title serif">一秒约齐大家的时间</Text><View className="traffic"><View className="dot free" /><View className="dot tentative" /><View className="dot busy" /></View></View>
        <Text className="hero-copy">在日历上用绿、黄、红标出有空、待定与不行，系统自动汇总全员最佳日期。</Text>
        <View className="hero-actions">
          <ScheduleButton className="primary-button create-button" onClick={() => { void Taro.navigateTo({ url: "/pages/create/index" }).catch(() => Taro.showToast({ title: "打开失败，请重试", icon: "none" })) }}><Image className="icon" src={add} mode="aspectFit" />发起新统计</ScheduleButton>
          <ScheduleButton className="secondary-button join-button" onClick={openJoin}><Image className="icon icon-small" src={qr} mode="aspectFit" />口令加入</ScheduleButton>
        </View>
      </View>
      <View className="section">
        <View className="section-heading"><Text className="section-title">我的统计表</Text>{hasSnapshot && <Text className="section-count mono">共 {items.length} 个 · {dataMode === "remote" ? "云端" : "本地"}</Text>}</View>
        {hasSnapshot && refreshStatus}
        <View className="poll-list">
          {!hasSnapshot ? <View className="empty-state">{refreshStatus}</View>
            : items.length ? items.map(poll => <PollCard key={poll.id} poll={poll} onOpen={openPoll} />)
              : <View className="empty-state">{loading || loadError ? "上次暂无统计表" : "暂无统计表"}</View>}
        </View>
      </View>
    </View> : dataMode === "remote" && !hasSnapshot && !wechatSignedIn ? <View className="main">
      <View className="sheet empty-state">{refreshStatus}</View>
    </View> : <View className="main">
      <View className="sheet profile-sheet">
        {refreshStatus}
        <View className="identity"><ProfileAvatar name={nickname} path={avatarPath} className="avatar" size={108} fallbackIcon={signedIn ? personTeal : personMuted} />
          <View className="identity-text">
            <View className="identity-title"><Text className="serif profile-name">{nickname}</Text><Text className="identity-badge">{wechatSignedIn ? "微信已登录" : "游客模式"}</Text></View>
            {wechatSignedIn && <Text className="hero-copy">在其他设备登录同一微信可找回记录</Text>}
            {!signedIn && <Text className="hero-copy">游客也可发起、加入与标注</Text>}
          </View>
        </View>
        {!signedIn && canLogin && <View className="profile-login">
          <ScheduleButton className="primary-button login-button" disabled={changingSession} onClick={startLogin}><Image className="icon" src={chat} mode="aspectFit" />{changingSession ? "登录中…" : "微信一键登录"}</ScheduleButton>
          <View className="login-consent">
            <CheckboxGroup className="login-agreement" onChange={event => { setAcceptedTerms(event.detail.value.includes("accepted")); setLoginError("") }}>
              <Label className="login-agreement-target">
                <Checkbox value="accepted" checked={acceptedTerms} disabled={changingSession} aria-label="我已阅读并同意用户协议和隐私政策" />
                <Text>我已阅读并同意</Text>
              </Label>
            </CheckboxGroup>
            <View className="login-consent-copy">{agreementLinks}</View>
          </View>
          {loginError && <View className="login-error" role="alert">{loginError}</View>}
          {canLogin && <Text className="login-hint">登录可关联此设备的游客记录。头像和昵称可跳过。</Text>}
        </View>}
        <View className="profile-stats"><View className="stat"><Text className="stat-value mono teal">{stats.created}</Text><Text>我发起的</Text></View><View className="stat"><Text className="stat-value mono">{stats.joined}</Text><Text>我参与的</Text></View></View>
      </View>
      <View className="actions-sheet">
        <View aria-role="button" className="profile-row" hoverClass="pressed" onClick={editNickname}><Image className="icon" src={badge} mode="aspectFit" /><Text className="row-name">修改标注显示昵称</Text><Text className="row-value">{nickname}</Text><Image className="icon icon-small" src={chevron} mode="aspectFit" /></View>
        {canSetAvatar && <ScheduleButton className="profile-row avatar-picker avatar-upload" disabled={savingAvatar || changingSession} onClick={() => { void updateAvatar(chooseAvatarUpload) }}><Image className="icon" src={personTeal} mode="aspectFit" /><Text className="row-name">上传头像</Text><Text className="row-value">{savingAvatar ? "保存中…" : "同表成员可见"}</Text><Image className="icon icon-small" src={chevron} mode="aspectFit" /></ScheduleButton>}
        {canChooseAvatar && <ScheduleButton className="profile-row avatar-picker" openType="chooseAvatar" disabled={savingAvatar || changingSession} onChooseAvatar={event => { const file = event.detail?.avatarUrl; if (typeof file === "string" && file) void updateAvatar(async () => file) }}><Image className="icon" src={personTeal} mode="aspectFit" /><Text className="row-name">使用当前微信头像</Text><Image className="icon icon-small" src={chevron} mode="aspectFit" /></ScheduleButton>}
        {canSetAvatar && !!avatarPath && <ScheduleButton className="profile-row avatar-picker avatar-reset" disabled={savingAvatar || changingSession} onClick={() => { void updateAvatar(async () => null) }}><Text className="row-name">移除头像</Text></ScheduleButton>}
        <View className="profile-row policy-links"><Text className="policy-link" aria-role="button" onClick={() => setPolicy("terms")}>用户协议</Text><Text className="policy-link" aria-role="button" onClick={() => { void showPrivacyPolicy() }}>隐私政策</Text></View>
        <View aria-role="button" className="profile-row" hoverClass="pressed" onClick={() => { void Taro.showModal({ title: "哪天有空统计表", content: dataMode === "remote" ? "v1.0 · 轻量日程投票\n当前记录保存在云端数据库，凭 6 位编号邀请好友一起标注。同一统计表的成员可互相查看昵称与逐日标注，请避免填写敏感个人信息。" : "v1.0 · 轻量日程投票\n当前记录仅存于本机，清除小程序缓存可能导致历史记录丢失。尚未连接真实数据库。", showCancel: false }) }}><Image className="icon" src={info} mode="aspectFit" /><Text className="row-name">关于哪天有空统计表</Text><Text className="row-value mono">v1.0</Text><Image className="icon icon-small" src={chevron} mode="aspectFit" /></View>
      </View>
      {wechatSignedIn && <ScheduleButton className="secondary-button logout" disabled={changingSession || savingAvatar} onClick={() => { void logoutWechat() }}>退出微信登录</ScheduleButton>}
    </View>}
    <View className="tab-bar">
      <View aria-role="button" className={"tab " + (tab === "polls" ? "active" : "")} onClick={() => setTab("polls")}><Image className="tab-icon" src={tab === "polls" ? calendarTeal : calendarMuted} mode="aspectFit" /><Text>统计表</Text></View>
      <View aria-role="button" className={"tab " + (tab === "profile" ? "active" : "")} onClick={() => setTab("profile")}><Image className="tab-icon" src={tab === "profile" ? personTeal : personMuted} mode="aspectFit" /><Text>我的</Text></View>
    </View>
    {joinOpen && <View className="modal-backdrop" onClick={closeJoin}><View className="join-modal" onClick={e => e.stopPropagation()}>
      <View className="modal-heading"><Text>输入 6 位数编号加入</Text><View aria-role="button" className="modal-close" onClick={closeJoin} aria-label="关闭弹窗">×</View></View>
      <View className="join-field"><Text className="field-label">粘贴或输入统计表编号（如 284910）</Text>
        <ScheduleInput className="code-input mono" type="number" maxlength={6} placeholder="请输入 6 位数字编号" placeholderClass="code-placeholder" value={joinCode} onInput={e => { setJoinCode(e.detail.value.replace(/[^0-9]/g, "").slice(0, 6)); setJoinError("") }} confirmType="done" onConfirm={() => { void confirmJoin() }} disabled={joining} />
        {joinError && <Text className="join-error">{joinError}</Text>}
      </View>
      <View className="modal-actions"><ScheduleButton className="cancel-button" onClick={closeJoin} disabled={joining}>取消</ScheduleButton><ScheduleButton className="confirm-button" onClick={() => { void confirmJoin() }} disabled={joining}>{joining ? "查询中…" : "加入统计表"}</ScheduleButton></View>
    </View></View>}
    {nicknameOpen && <View className="modal-backdrop" onClick={closeNickname}><View className="join-modal" onClick={e => e.stopPropagation()}>
      {canFillWechatNickname ? <Form onSubmit={event => { void saveNickname(event.detail.value?.nickname) }}>{nicknameFields}</Form> : nicknameFields}
    </View></View>}
    {setupOpen && wechatSignedIn && <ProfileSetup wechatNickname={canFillWechatNickname} wechatAvatar={canChooseAvatar} onClose={() => { setSetupOpen(false); void reloadPolls() }} />}
    {agreementOpen && <View className="modal-backdrop" onClick={() => setAgreementOpen(false)}><View className="join-modal agreement-modal" onClick={event => event.stopPropagation()}>
      <View className="modal-heading"><Text>登录前请确认协议</Text></View>
      <View className="agreement-links">{agreementLinks}</View>
      <View className="modal-actions agreement-actions"><ScheduleButton className="cancel-button agreement-cancel" onClick={() => setAgreementOpen(false)}>暂不登录</ScheduleButton><ScheduleButton className="confirm-button agreement-confirm" onClick={acceptLoginAgreement}>同意并登录</ScheduleButton></View>
    </View></View>}
    {policy && <View className="modal-backdrop policy-backdrop" onClick={() => setPolicy(null)}><View className="join-modal policy-modal" onClick={event => event.stopPropagation()}>
      <View className="modal-heading"><Text>{policies[policy].title}</Text><View className="modal-close" aria-role="button" aria-label="关闭" onClick={() => setPolicy(null)}>×</View></View>
      <ScrollView className="policy-scroll" scrollY>{policies[policy].sections.map(([title, content]) => <View key={title} className="policy-section"><Text className="field-label">{title}</Text><Text className="policy-paragraph">{content}</Text></View>)}</ScrollView>
      <View className="modal-actions"><ScheduleButton className="confirm-button" onClick={() => setPolicy(null)}>关闭</ScheduleButton></View>
    </View></View>}
  </View>
}
