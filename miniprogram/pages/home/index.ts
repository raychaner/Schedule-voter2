import { polls, identity, isValidJoinCode } from '../../services/poll'
import { profileCounts } from '../../utils/home'
import type { PollListItem } from '../../types/poll'

Page({
  data: {
    tab: 'polls' as 'polls' | 'profile',
    visiblePolls: [] as PollListItem[],
    stats: { created: 0, joined: 0 },
    loading: true,
    loadError: false,
    loadErrorMessage: '',
    nickname: '临时访客',
    statusBarHeight: 20,
    navHeight: 44,
    navRight: 100,
    joinOpen: false,
    joinCode: '',
    joinError: '',
    joining: false,
    demoSignedIn: false,
  },
  onLoad() {
    const { statusBarHeight = 20, windowWidth } = wx.getWindowInfo()
    const capsule = wx.getMenuButtonBoundingClientRect()
    const validCapsule = capsule.width > 0 && capsule.top >= statusBarHeight && capsule.left > 0
    this.setData({
      statusBarHeight,
      navHeight: validCapsule ? capsule.height + 2 * (capsule.top - statusBarHeight) : 44,
      navRight: validCapsule ? windowWidth - capsule.left + 8 : 100,
    })
  },
  onShow() { void this.reloadPolls() },
  async reloadPolls() {
    this.setData({ loading: true, loadError: false, loadErrorMessage: '' })
    try {
      const allPolls = await polls.list()
      const profile = await identity.getProfile()
      this.setData({ visiblePolls: allPolls, stats: profileCounts(allPolls), nickname: profile.nickname, loading: false })
    } catch {
      this.setData({ visiblePolls: [], stats: { created: 0, joined: 0 }, loading: false, loadError: true, loadErrorMessage: '本地数据加载失败（原数据未覆盖）' })
    }
  },
  switchTab(event: WechatMiniprogram.TouchEvent) {
    const tab = event.currentTarget.dataset.tab
    if (tab === 'polls' || tab === 'profile') this.setData({ tab })
  },
  openCreate() { wx.navigateTo({ url: '/pages/create/index' }) },
  openPoll(event: WechatMiniprogram.CustomEvent<{ id: string }>) {
    wx.navigateTo({ url: `/pages/results/index?id=${encodeURIComponent(event.detail.id)}` })
  },
  openJoin() { this.setData({ joinOpen: true, joinCode: '', joinError: '' }) },
  closeJoin() {
    if (!this.data.joining) this.setData({ joinOpen: false, joinError: '' })
  },
  stopBubble() {},
  inputJoin(event: WechatMiniprogram.Input) {
    this.setData({ joinCode: event.detail.value.replace(/[^0-9]/g, '').slice(0, 6), joinError: '' })
  },
  async confirmJoin() {
    if (this.data.joining) return
    const code = this.data.joinCode.trim()
    if (!isValidJoinCode(code)) {
      this.setData({ joinError: '请输入 6 位数字编号' })
      return
    }
    this.setData({ joining: true, joinError: '' })
    try {
      const poll = await polls.join(code)
      if (!poll) {
        this.setData({ joining: false, joinError: '未找到本机统计表，请确认编号' })
        return
      }
      wx.navigateTo({
        url: `/pages/results/index?id=${encodeURIComponent(poll.id)}`,
        success: () => this.setData({ joining: false, joinOpen: false, joinCode: '' }),
        fail: () => {
          this.setData({ joining: false, joinError: '已加入，但打开失败，请重试' })
          void this.reloadPolls()
        },
      })
    } catch {
      this.setData({ joining: false, joinError: '加入失败，请重试' })
    }
  },
  previewLogin() {
    wx.showModal({
      title: '本地登录演示',
      content: '真实微信账号关联尚未接入。是否仅预览登录后的界面？不会获取微信账号或个人信息。',
      confirmText: '预览',
      success: result => { if (result.confirm) this.setData({ demoSignedIn: true }) },
    })
  },
  logout() { this.setData({ demoSignedIn: false }); wx.showToast({ title: '已退出演示', icon: 'none' }) },
  editNickname() {
    wx.showModal({
      title: '修改标注显示昵称', editable: true, placeholderText: '请输入 1–20 字符的昵称', content: this.data.nickname,
      confirmText: '保存',
      success: async result => {
        if (!result.confirm) return
        const name = (result.content ?? '').trim()
        if (!name || name.length > 20) { wx.showToast({ title: '昵称须为 1–20 个字符', icon: 'none' }); return }
        try {
          const profile = await identity.rename(name)
          this.setData({ nickname: profile.nickname })
          wx.showToast({ title: '昵称已保存', icon: 'success' })
        } catch { wx.showToast({ title: '保存失败，请重试', icon: 'none' }) }
      },
    })
  },
  showAbout() { wx.showModal({ title: '哪天有空统计表', content: 'v1.0 · 轻量日程投票\n当前记录仅存于本机，清除小程序缓存可能导致历史记录丢失。尚未连接真实数据库。', showCancel: false }) },
})

