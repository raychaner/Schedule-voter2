import { useRef, useState } from "react"
import { Form, Image, Text, View } from "@tarojs/components"
import { ScheduleButton, ScheduleInput } from "../../components/schedule-ui"
import { identity } from "../../services/poll"
import { chooseAvatarUpload, readAvatarUpload } from "../../services/platform/wechat-avatar"

export function ProfileSetup({ wechatNickname, wechatAvatar, onClose }: {
  wechatNickname: boolean; wechatAvatar: boolean; onClose: () => void;
}) {
  const [useWechatNickname, setUseWechatNickname] = useState(wechatNickname)
  const [nickname, setNickname] = useState("")
  const [avatar, setAvatar] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const lock = useRef(false)
  const savedNickname = useRef("")

  async function selectPhoto() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError("")
    try {
      const file = await chooseAvatarUpload()
      if (file) setAvatar(file)
    } catch { setError("无法选择照片，请重试") }
    finally { lock.current = false; setBusy(false) }
  }

  async function save(value: unknown) {
    if (lock.current) return
    const name = typeof value === "string" ? value.trim() : ""
    if (name.length > 20) { setError("昵称最多 20 个字符"); return }
    lock.current = true; setBusy(true); setError("")
    try {
      const image = avatar ? await readAvatarUpload(avatar) : null
      if (name && savedNickname.current !== name) {
        await identity.rename(name)
        savedNickname.current = name
      }
      if (image) {
        if (!identity.updateAvatar) throw new Error("头像服务暂不可用")
        await identity.updateAvatar(image)
      }
      onClose()
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "保存失败，请重试"
      setError(savedNickname.current ? `昵称已保存。头像未保存：${detail}` : detail)
    } finally { lock.current = false; setBusy(false) }
  }

  return <View className="modal-backdrop"><View className="join-modal profile-setup">
    <Form onSubmit={event => { void save(event.detail.value?.nickname) }}>
      <View className="modal-heading"><Text>设置头像和昵称</Text></View>
      <View className="join-field">
        <Text className="field-label">昵称</Text>
        {wechatNickname && <View className="setup-choices">
          <ScheduleButton className={`setup-choice ${useWechatNickname ? "setup-selected" : ""}`} disabled={busy} onClick={() => setUseWechatNickname(true)}>选用微信昵称</ScheduleButton>
          <ScheduleButton className={`setup-choice ${!useWechatNickname ? "setup-selected" : ""}`} disabled={busy} onClick={() => setUseWechatNickname(false)}>自己填写</ScheduleButton>
        </View>}
        <ScheduleInput key={useWechatNickname ? "wechat" : "manual"} className="code-input nickname-input setup-nickname" name="nickname" type={useWechatNickname ? "nickname" : "text"} maxlength={20} value={nickname} disabled={busy} placeholder={useWechatNickname ? "点此选择键盘建议中的微信昵称" : "输入昵称，可留空"} onInput={event => setNickname(event.detail.value)} />
      </View>
      <View className="join-field">
        <Text className="field-label">头像</Text>
        <View className="setup-choices">
          {wechatAvatar && <ScheduleButton className="setup-choice setup-wechat-avatar" openType="chooseAvatar" disabled={busy}
            onChooseAvatar={event => {
              const file = event.detail?.avatarUrl
              if (!lock.current && typeof file === "string" && file) { setAvatar(file); setError("") }
            }}
          >使用微信头像</ScheduleButton>}
          <ScheduleButton className="setup-choice setup-upload" disabled={busy} onClick={() => { void selectPhoto() }}>从相册上传</ScheduleButton>
        </View>
        {avatar && <View className="setup-preview"><Image className="setup-photo" src={avatar} mode="aspectFill" /><ScheduleButton className="setup-choice" disabled={busy} onClick={() => setAvatar("")}>取消选择</ScheduleButton></View>}
      </View>
      <Text className="small-text">保存后，同一张统计表的成员可以看到你的头像和昵称。头像和昵称都可以跳过。</Text>
      {error && <View className="join-error" role="alert">{error}</View>}
      <View className="modal-actions setup-actions">
        <ScheduleButton className="cancel-button setup-skip" disabled={busy} onClick={() => { if (!lock.current) onClose() }}>暂不设置</ScheduleButton>
        <ScheduleButton className="confirm-button setup-save" formType="submit" disabled={busy}>{busy ? "请稍候…" : "保存资料"}</ScheduleButton>
      </View>
    </Form>
  </View></View>
}
