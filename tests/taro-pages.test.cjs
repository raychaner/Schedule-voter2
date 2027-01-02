const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { taroStorage } = require('./storage-stub.cjs')

// Exercise actual React page callbacks with a lightweight hook harness and a
// Taro API test double; this is not a browser or WeChat rendering test.
let active
const reactHooks = {
  useState(initial) {
    const h = active, i = h.cursor++
    if (!(i in h.slots)) h.slots[i] = typeof initial === 'function' ? initial() : initial
    return [h.slots[i], value => { h.slots[i] = typeof value === 'function' ? value(h.slots[i]) : value }]
  },
  useRef(initial) {
    const h = active, i = h.cursor++
    if (!(i in h.slots)) h.slots[i] = { current: initial }
    return h.slots[i]
  },
  useEffect(effect) {
    const h = active, i = h.cursor++
    if (h.effects && !(i in h.effects)) h.effects[i] = effect()
  },
  useMemo(factory) { active.cursor++; return factory() },
  forwardRef(render) { return render },
}
const notices = [], routes = []
let failRedirect = false, failNavigate = false
const taro = {
  ...taroStorage, ENV_TYPE: { WEAPP: 'WEAPP', WEB: 'WEB' },
  getEnv: () => 'WEB',
  showToast: async o => { notices.push(o.title) },
  navigateTo: async o => { routes.push(o.url); if (failNavigate) throw Error("navigation failed") },
  redirectTo: async o => { routes.push(o.url); if (failRedirect) throw Error('navigation failed') },
  getCurrentPages: () => [],
  navigateBack: async o => { routes.push(o.delta) },
  reLaunch: async o => { routes.push(o.url) },
  showModal: async () => ({ confirm: true }),
  getWindowInfo: () => ({ windowWidth: 375, windowHeight: 800 }),
}
const originalLoad = Module._load
Module._load = function (id, ...args) {
  if (id === 'react') return reactHooks
  if (id === '@tarojs/components') return { View: 'View', Text: 'Text', Image: 'Image', Button: 'Button', Input: 'Input', Checkbox: 'Checkbox', CheckboxGroup: 'CheckboxGroup', Label: 'Label', Form: 'Form', ScrollView: 'ScrollView', Textarea: 'Textarea' }
  if (id === '@tarojs/taro') return { __esModule: true, default: taro, useDidShow(fn) { active.onShow = fn }, useLoad(fn) { active.onLoad = fn }, useShareAppMessage(fn) { active.onShare = fn } }
  if (id === 'react/jsx-runtime') {
    const element = (type, props, key) => ({ type, props, key })
    return { jsx: element, jsxs: element }
  }
  if (id.startsWith('@/')) {
    const base = path.join(__dirname, '..', 'src', id.slice(2))
    const resolved = [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')].find(p => fs.existsSync(p) && fs.statSync(p).isFile())
    if (!resolved) throw new Error(`Cannot resolve alias import: ${id}`)
    return originalLoad.call(this, resolved, ...args)
  }
  return originalLoad.call(this, id, ...args)
}
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  })
  module._compile(outputText, filename)
}
require.extensions['.css'] = m => { m.exports = '' }
require.extensions['.svg'] = (m, filename) => { m.exports = { default: filename } }

const Home = require('../src/pages/home/index.tsx').default
const Create = require('../src/pages/create/index.tsx').default
const Results = require('../src/pages/results/index.tsx').default
const { home, polls, identity, dataMode, isValidJoinCode } = require('../src/services/poll.ts')
Module._load = originalLoad

function mount(page, runMountEffects = false) {
  const h = {
    effects: runMountEffects ? [] : null,
    unmount() { h.effects?.forEach(cleanup => cleanup?.()) },
    slots: [],
    cursor: 0,
    render() {
      active = h
      h.cursor = 0
      let tree = page()
      while (typeof tree?.type === 'function') tree = tree.type(tree.props)
      active = null
      h.tree = tree
      return tree
    },
  }
  h.render()
  return h
}
function walk(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (Array.isArray(node)) { for (const child of node) { const match = walk(child, predicate); if (match) return match } return undefined }
  if (node.props && predicate(node)) return node
  return walk(node.props?.children, predicate)
}
function find(h, cls) {
  const node = walk(h.render(), n => (n.props.className || '').split(' ').includes(cls))
  assert.ok(node, 'missing ' + cls); return node
}
function click(h, cls) { return find(h, cls).props.onClick() }
function input(h, cls, value) { find(h, cls).props.onInput({ detail: { value } }) }
function tick() { return new Promise(resolve => setImmediate(resolve)) }

async function saveCurrent(repo, id, answers, notes) {
  return repo.saveAnswers(id, answers, notes, (await repo.getDetail(id))?.answerVersion)
}

test('all WeChat routes show the release configuration error without mounting the business page', () => {
  const services = require('../src/services/poll.ts')
  const original = services.releaseDemoBlocked
  try {
    services.releaseDemoBlocked = true
    for (const page of [Home, Create, Results]) {
      const h = mount(page)
      assert.match(find(h, 'empty-state').props.children.props.children, /版本配置错误/)
      assert.equal(h.cursor, 0)
      assert.equal(h.onShow, undefined)
      assert.equal(h.onLoad, undefined)
    }
  } finally { services.releaseDemoBlocked = original }
})
async function editCurrent(repo, id, input) {
  return repo.edit(id, input, (await repo.getDetail(id))?.editVersion)
}

test('Taro home loads demo records, validates join code and persists nickname', async () => {
  const h = mount(Home)
  h.onShow(); await tick()
  assert.ok(walk(h.render(), n => n.type?.name === 'PollCard' && n.props.poll.code === '284910'))
  click(h, 'join-button')
  input(h, 'code-input', 'abc123')
  click(h, 'confirm-button'); await tick()
  assert.match(find(h, 'join-error').props.children, /6 位/)
  input(h, 'code-input', '000000')
  click(h, 'confirm-button'); await tick()
  assert.match(find(h, 'join-error').props.children, /未找到/)
  input(h, 'code-input', '284910')
  click(h, 'confirm-button'); await tick()
  assert.match(routes.at(-1), /demo-284910/)
  assert.equal(walk(h.render(), n => n.props.className === 'join-modal'), undefined)
  const tab = walk(h.tree, n => n.props.className?.startsWith('tab ') && n.props.children?.some?.(x => x.props?.children === '我的'))
  assert.ok(tab); tab.props.onClick()
  click(h, 'profile-row')
  input(h, 'nickname-input', '  测试昵称  ')
  click(h, 'confirm-button'); await tick()
  assert.equal((await identity.getProfile()).nickname, '测试昵称')
  assert.equal(find(h, 'profile-name').props.children, '测试昵称')
})

test('local demo never offers fake WeChat login, even on a WeChat device', async () => {
  const original = taro.getEnv
  try {
    for (const platform of ['WEB', 'WEAPP']) {
      taro.getEnv = () => platform
      const h = mount(Home)
      h.onShow(); await tick()
      walk(h.render(), node => node.props.className?.startsWith('tab ') && node.props.children?.some?.(child => child.props?.children === '我的')).props.onClick()
      assert.equal(find(h, 'identity-badge').props.children, '游客模式')
      assert.equal(walk(h.render(), n => n.props.className?.includes('login-button')), undefined)
    }
  } finally { taro.getEnv = original }
})

test('WeChat login requires explicit agreement and opens optional first-login profile setup', async () => {
  const services = require('../src/services/poll.ts')
  const original = { dataMode: services.dataMode, identity: { ...identity }, getHome: home.getHome, taro: { ...taro } }
  const uploaded = []
  const flow = []
  let allowPrivacy = false
  const profile = { id: 'wechat-fixture-a', nickname: '游客昵称', wechatLinked: true }
  let activeProfile = { id: 'guest-fixture', nickname: '游客昵称' }
  const fs = {
    readFile({ filePath, success }) { success({ data: Buffer.from(filePath).toString('base64') }) },
  }
  try {
    services.dataMode = 'remote'
    taro.getEnv = () => 'WEAPP'
    taro.canIUse = () => true
    taro.login = async () => { flow.push('login'); return { code: 'fixture-wx-code' } }
    taro.requirePrivacyAuthorize = ({ success, fail }) => { flow.push('privacy'); if (allowPrivacy) success(); else fail() }
    taro.openPrivacyContract = ({ success }) => { flow.push('open-privacy'); success() }
    taro.compressImage = async ({ src }) => ({ tempFilePath: src })
    taro.chooseMedia = async () => ({ tempFiles: [{ tempFilePath: 'wxfile://album-photo' }] })
    taro.getFileSystemManager = () => fs
    home.getHome = async () => ({ profile: activeProfile, polls: [] })
    let validLogin = false
    identity.linkWechat = async code => {
      assert.equal(code, 'fixture-wx-code')
      if (!validLogin) return { status: 'linked', profile: activeProfile, firstLogin: false, conflictCount: 0 }
      activeProfile = profile
      return { status: 'linked', profile, firstLogin: true, conflictCount: 0 }
    }
    identity.rename = async name => { activeProfile.nickname = name; return activeProfile }
    identity.updateAvatar = async image => {
      uploaded.push(image)
      activeProfile.avatarRevision = image ? 'revision-' + uploaded.length : undefined
      return { avatarRevision: activeProfile.avatarRevision ?? null }
    }

    const h = mount(Home)
    h.onShow(); await tick()
    const tab = walk(h.render(), n => n.props.className?.startsWith('tab ') && n.props.children?.some?.(x => x.props?.children === '我的'))
    tab.props.onClick()
    assert.equal(walk(h.render(), n => n.props.openType === 'chooseAvatar'), undefined)
    click(h, 'primary-button'); await tick()
    assert.ok(find(h, 'agreement-modal'))
    assert.equal(walk(h.render(), n => n.props.className === 'policy-scroll'), undefined)
    assert.equal(walk(h.render(), n => n.type === 'Checkbox').props.checked, false)
    assert.deepEqual(flow, [])
    walk(find(h, 'agreement-modal'), n => n.props.className?.includes('terms-link')).props.onClick()
    assert.ok(find(h, 'policy-modal'))
    find(h, 'policy-modal').props.children[2].props.children.props.onClick()
    assert.ok(find(h, 'agreement-modal'))
    walk(find(h, 'agreement-modal'), n => n.props.className?.includes('privacy-link')).props.onClick()
    await tick()
    assert.ok(find(h, 'policy-modal'))
    find(h, 'policy-modal').props.children[2].props.children.props.onClick()
    assert.ok(find(h, 'agreement-modal'))
    assert.deepEqual(flow, [])
    click(h, 'agreement-cancel')
    assert.equal(walk(h.render(), n => n.props.className?.includes('agreement-modal')), undefined)
    assert.equal(walk(h.render(), n => n.type === 'Checkbox').props.checked, false)
    assert.deepEqual(flow, [])
    click(h, 'primary-button')
    click(h, 'agreement-confirm'); await tick()
    assert.equal(walk(h.render(), n => n.type === 'Checkbox').props.checked, true)
    assert.match(find(h, 'login-error').props.children, /未能完成隐私授权/)
    assert.deepEqual(flow, ['privacy'])
    find(h, 'login-agreement').props.onChange({ detail: { value: [] } })
    allowPrivacy = true
    click(h, 'primary-button'); await tick()
    click(h, 'agreement-confirm'); await tick()
    assert.deepEqual(flow, ['privacy', 'privacy', 'login'])
    assert.equal(find(h, 'identity-badge').props.children, '游客模式')
    assert.match(find(h, 'login-error').props.children, /身份验证未完成/)
    validLogin = true
    click(h, 'primary-button'); await tick()
    assert.deepEqual(flow, ['privacy', 'privacy', 'login', 'privacy', 'login'])
    assert.equal(find(h, 'identity-badge').props.children, '微信已登录')
    assert.equal(find(h, 'profile-name').props.children, '游客昵称')

    const setup = walk(h.render(), n => n.type?.name === 'ProfileSetup')
    const panel = mount(() => setup.type(setup.props))
    assert.equal(find(panel, 'setup-nickname').props.type, 'nickname')
    const manual = walk(panel.tree, n => n.props.children === '自己填写')
    manual.props.onClick()
    assert.equal(find(panel, 'setup-nickname').props.type, 'text')
    find(panel, 'setup-wechat-avatar').props.onChooseAvatar({ detail: { avatarUrl: 'wxfile://onboarding-avatar' } })
    assert.deepEqual(uploaded, [])
    walk(panel.render(), n => n.type === 'Form').props.onSubmit({ detail: { value: { nickname: ' 新昵称 ' } } }); await tick()
    assert.equal(activeProfile.nickname, '新昵称')
    assert.deepEqual(uploaded.map(value => Buffer.from(value, 'base64').toString()), ['wxfile://onboarding-avatar'])
    assert.equal(walk(h.render(), n => n.type?.name === 'ProfileSetup'), undefined)
    const skipped = mount(() => setup.type({ ...setup.props, onClose: () => flow.push('skip') }))
    click(skipped, 'setup-skip')
    assert.equal(flow.at(-1), 'skip')
    assert.equal(uploaded.length, 1)

    const picker = walk(h.render(), n => n.props.openType === 'chooseAvatar')
    assert.equal(picker.props.openType, 'chooseAvatar')
    picker.props.onChooseAvatar({ detail: { avatarUrl: 'wxfile://temp-one' } }); await tick()
    assert.equal(find(h, 'avatar').props.path, '/api/profile/avatar?v=revision-2')
    click(h, 'avatar-upload'); await tick()
    assert.deepEqual(uploaded.map(value => Buffer.from(value, 'base64').toString()), ['wxfile://onboarding-avatar', 'wxfile://temp-one', 'wxfile://album-photo'])
    assert.equal(find(h, 'avatar').props.path, '/api/profile/avatar?v=revision-3')

    click(h, 'profile-row')
    assert.equal(find(h, 'nickname-input').props.type, 'nickname')
    input(h, 'nickname-input', '尚未确认的旧值')
    assert.equal(find(h, 'confirm-button').props.formType, 'submit')
    walk(h.tree, n => n.type === 'Form').props.onSubmit({ detail: { value: { nickname: '' } } })
    assert.equal(activeProfile.nickname, '新昵称')
    walk(h.render(), n => n.type === 'Form').props.onSubmit({ detail: { value: { nickname: ' 微信昵称 ' } } }); await tick()
    assert.equal(activeProfile.nickname, '微信昵称')

    activeProfile = { id: 'wechat-fixture-b', nickname: '另一账号', wechatLinked: true }
    h.onShow(); await tick()
    assert.equal(find(h, 'avatar').props.path, '')
    activeProfile = profile
    h.onShow(); await tick()
    assert.equal(find(h, 'avatar').props.path, '/api/profile/avatar?v=revision-3')
    click(h, 'avatar-reset'); await tick()
    assert.equal(uploaded.at(-1), null)
    assert.equal(find(h, 'avatar').props.path, '')
  } finally {
    services.dataMode = original.dataMode
    Object.assign(identity, original.identity)
    home.getHome = original.getHome
    delete taro.login
    delete taro.requirePrivacyAuthorize
    delete taro.openPrivacyContract
    delete taro.compressImage
    delete taro.chooseMedia
    delete taro.canIUse
    delete taro.getFileSystemManager
    Object.assign(taro, original.taro)
  }
})

test('WeChat merge signs in before the choice and keeps the latest answers when dismissed', async () => {
  const services = require('../src/services/poll.ts')
  const original = { dataMode: services.dataMode, identity: { ...identity }, getHome: home.getHome, taro: { ...taro } }
  const guest = { id: 'merge-guest', nickname: '游客' }
  const profile = { id: 'merge-wechat', nickname: '微信用户', wechatLinked: true }
  try {
    services.dataMode = 'remote'
    taro.getEnv = () => 'WEAPP'
    taro.canIUse = () => true
    taro.requirePrivacyAuthorize = ({ success }) => success()
    for (const [tapIndex, preference] of [[null, 'latest'], [2, 'guest']]) {
      const flow = []
      let activeProfile = guest
      home.getHome = async () => ({ profile: activeProfile, polls: [] })
      taro.login = async () => { flow.push('login'); return { code: 'fixture-wx-code' } }
      identity.linkWechat = async () => {
        flow.push('merged')
        activeProfile = profile
        return { status: 'linked', profile, firstLogin: false, conflictCount: 1 }
      }
      identity.resolveWechatMerge = async choice => {
        flow.push(choice)
        return { status: 'resolved' }
      }
      let closePrompt
      taro.showActionSheet = () => new Promise((resolve, reject) => {
        closePrompt = () => tapIndex === null ? reject(new Error('cancel')) : resolve({ tapIndex })
      })
      const h = mount(Home)
      h.onShow(); await tick()
      walk(h.render(), node => node.props.className?.startsWith('tab ') && node.props.children?.some?.(child => child.props?.children === '我的')).props.onClick()
      click(h, 'primary-button')
      click(h, 'agreement-confirm'); await tick()
      assert.equal(find(h, 'identity-badge').props.children, '微信已登录')
      assert.deepEqual(flow, ['login', 'merged'])
      closePrompt(); await tick()
      assert.equal(find(h, 'identity-badge').props.children, '微信已登录')
      assert.deepEqual(flow, ['login', 'merged', preference])
      assert.ok(walk(h.render(), n => n.type?.name === 'ProfileSetup'), 'existing account with incomplete profile gets optional setup')
    }
  } finally {
    services.dataMode = original.dataMode
    Object.assign(identity, original.identity)
    home.getHome = original.getHome
    delete taro.login
    delete taro.requirePrivacyAuthorize
    delete taro.canIUse
    delete taro.showActionSheet
    Object.assign(taro, original.taro)
  }
})

test('Taro create validates required fields, retains draft on failure and retries redirect without duplicate', async () => {
  const h = mount(Create)
  click(h, 'primary-button'); await tick()
  assert.match(notices.at(-1), /主题/)
  const title = walk(h.render(), n => n.props.className === 'form-input' && n.props.maxlength === 32)
  title.props.onInput({ detail: { value: '测试跨年活动' } })
  assert.equal(walk(h.render(), n => n.props.className === 'form-input' && n.props.maxlength === 60), undefined)
  const calendar = walk(h.render(), n => n.type?.name === 'CandidateCalendar')
  calendar.props.onToggle('2026-12-31')
  calendar.props.onToggle('2027-01-01')
  const header = walk(h.render(), n => n.type?.name === 'ScheduleHeader')
  header.props.onBack()
  assert.ok(find(h, 'leave-heading'))
  click(h, 'stay-button')
  const base = (await polls.list()).length
  const create = polls.create
  polls.create = async () => { throw Error('write failed') }
  try { click(h, 'primary-button'); await tick() } finally { polls.create = create }
  assert.match(notices.at(-1), /生成失败/)
  assert.equal(walk(h.render(), n => n.props.className === 'form-input' && n.props.maxlength === 32).props.value, '测试跨年活动')
  failRedirect = true
  const button = find(h, 'primary-button')
  button.props.onClick(); button.props.onClick(); await tick()
  assert.equal((await polls.list()).length, base + 1)
  assert.match(notices.at(-1), /已生成/)
  const first = routes.at(-1)
  assert.equal(new URLSearchParams(first.split('?')[1]).get('mode'), 'vote')
  failRedirect = false
  click(h, 'primary-button'); await tick()
  assert.equal(routes.at(-1), first)
  assert.equal((await polls.list()).length, base + 1)
  const poll = await polls.getDetail(new URLSearchParams(first.split('?')[1]).get('id'))
  assert.deepEqual(poll.candidateDates, ['2026-12-31', '2027-01-01'])
  assert.equal(poll.note, '')
})

test('Taro renders member names and avatars in both daily details and the date popover', async () => {
  const id = 'demo-284910'
  const day = '2027-01-01'
  const h = mount(Results)
  h.onLoad({ id }); await tick()

  function assertPeople(section) {
    const details = walk(section, node => node.type?.name === 'DetailRows')
    assert.ok(details)
    const tree = details.type(details.props)
    const row = walk(tree, node => node.props.className === 'detail-row')
    const person = row.props.children[1].find(node => node.props.children[1].props.children === '林晓')
    assert.equal(person.props.className, 'detail-person')
    assert.equal(person.props.children[0].type.name, 'ProfileAvatar')
    assert.equal(person.props.children[1].props.className, 'person-name')
  }

  assertPeople(walk(h.render(), node => node.props.id === 'detail-' + day))
  walk(h.tree, node => node.props.id === 'date-' + day).props.onClick({ stopPropagation() {} })
  assertPeople(find(h, 'date-popover-card'))
})

test('Taro results hides historical notes, keeps status drafts after failure and discards changes', async () => {
  const created = await polls.create({ title: '备注测试', note: '活动整体备注', candidateDates: ['2026-12-31', '2027-01-01'] })
  await saveCurrent(polls, created.id, {}, { '2027-01-01': '历史逐日备注' })
  const h = mount(Results)
  h.onLoad({ id: created.id }); await tick()
  assert.ok(find(h, 'recommendation'))
  assert.equal(walk(h.render(), n => n.props.className === 'note'), undefined)
  const date = key => walk(h.render(), node => node.props.id === 'date-' + key)
  // Summary opens date detail without changing the stored answer.
  let stopped = 0
  const calendarClick = { detail: { x: 200, y: 350 }, stopPropagation() { stopped++ } }
  date('2026-12-31').props.onClick(calendarClick)
  assert.match(find(h, 'date-popover-card').props.style.gridRow, /^\d+ \/ span 1$/)
  date('2027-01-01').props.onClick(calendarClick)
  const popup = find(h, 'date-popover-card')
  assert.equal(popup.props.children[0].props.children.props.date.key, '2027-01-01')
  popup.props.onClick(calendarClick)
  assert.equal(stopped, 3)
  h.render().props.onClick()
  assert.equal(walk(h.render(), node => node.props.className?.includes('date-popover-card')), undefined)
  click(h, 'vote-main')
  const first = date('2026-12-31')
  first.props.onClick({})
  assert.match(date('2026-12-31').props.className, /status-free/)
  const second = date('2027-01-01')
  assert.equal(second.props.onLongPress, undefined)
  assert.equal(walk(h.render(), n => n.props.className === 'note-popover-card'), undefined)
  assert.match(second.props.className, /status-unanswered/)
  assert.equal((await polls.getDetail(created.id)).submittedCount, 0)
  const header = walk(h.render(), n => n.type?.name === 'ScheduleHeader')
  header.props.onBack()
  assert.ok(find(h, 'leave-heading'))
  click(h, 'stay-button')
  const save = polls.saveAnswers
  polls.saveAnswers = async () => { throw Error('simulated write failure') }
  try { click(h, 'vote-main'); await tick() } finally { polls.saveAnswers = save }
  assert.match(notices.at(-1), /保存失败/)
  assert.match(date('2026-12-31').props.className, /status-free/)
  click(h, 'vote-main'); await tick()
  assert.ok(find(h, 'recommendation'))
  const persisted = await polls.getDetail(created.id)
  const me = persisted.members.find(member => member.isMe)
  assert.deepEqual(me.answers, { '2026-12-31': 'free' })
  assert.deepEqual(me.notes, { '2027-01-01': '历史逐日备注' })
  assert.equal(persisted.note, '活动整体备注')
  assert.equal(persisted.allFreeDays, 1)
  click(h, 'vote-main')
  date('2026-12-31').props.onClick({})
  assert.match(date('2026-12-31').props.className, /status-tentative/)
  walk(h.render(), n => n.type?.name === 'ScheduleHeader').props.onBack()
  click(h, 'discard-button'); await tick()
  assert.match(date('2026-12-31').props.className, /status-free/)
})

test('Taro results owner editor locks existing dates, adds candidate and leaves original answers intact', async () => {
  const created = await polls.create({ title: '旧主题', note: '旧活动备注', candidateDates: ['2026-12-31'] })
  await saveCurrent(polls, created.id, { '2026-12-31': 'free' }, {'2026-12-31': '个人备注'})
  const h = mount(Results); h.onLoad({ id: created.id }); await tick()
  click(h, 'edit-action')
  const title = walk(h.render(), n => n.props.className === 'form-input' && n.props.maxlength === 32)
  title.props.onInput({ detail: { value: '新主题' } })
  const calendar = walk(h.render(), n => n.type?.name === 'CandidateCalendar')
  assert.equal(calendar.props.cells.find(cell => cell.key === '2026-12-31').locked, true)
  calendar.props.onToggle('2026-12-31')
  calendar.props.onToggle('2026-12-30')
  click(h, 'edit-submit'); await tick()
  const updated = await polls.getDetail(created.id)
  assert.equal(updated.title, '新主题')
  assert.equal(updated.note, '旧活动备注')
  assert.deepEqual(updated.candidateDates, ['2026-12-30', '2026-12-31'])
  assert.deepEqual(updated.members.find(m => m.isMe).notes, {'2026-12-31': '个人备注'})
  assert.deepEqual(updated.members.find(m => m.isMe).answers, {'2026-12-31': 'free'})
  assert.equal(updated.allFreeDays, 1)
})

const { summarizeDates, getRecommendations, resultMonths } = require('../src/utils/results.ts')
test('Taro fixture summaries are computed from real fixture answers and match the Stitch reference', async () => {
  const poll = await polls.getDetail('demo-284910')
  const details = summarizeDates(poll)
  assert.equal(details.length, 8)
  assert.deepEqual(getRecommendations(details).dates.map(date => date.key), ['2027-01-01', '2027-01-03'])
  assert.equal(details.find(date => date.key === '2027-01-04').busy, 3)
  assert.equal(details.find(date => date.key === '2026-12-31').tentative, 1)
  assert.deepEqual(details[0].rows.find(row => row.status === 'tentative').people.map(person => person.name), ['苏菲'])
  assert.deepEqual(details.find(date => date.key === '2027-01-02').rows.find(row => row.status === 'tentative').people.map(person => person.name), ['周周'])
  assert.ok(poll.members.every(member => !Object.hasOwn(member, 'notes')))
  assert.ok(poll.note.length > 0)
  const months = resultMonths(poll, details, 'summary', {})
  assert.equal(months.length, 2)
  assert.deepEqual(months.map(month => month.count), [1, 7])
  assert.equal(months[0].cells[0].key, '2026-12-20')
  assert.equal(months[1].cells.filter(cell => cell.candidate).length, 7)
})

test('Taro submitted scope treats unanswered independently and ranks non-unanimous ties by free and tentative', async () => {
  const base = await polls.getDetail('demo-284910')
  const keys = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']
  const poll = { ...base, candidateDates: keys, members: [
    { id: 'a', name: '甲', isMe: false, submitted: true, answers: { [keys[0]]: 'free', [keys[1]]: 'free', [keys[2]]: 'free', [keys[3]]: 'busy' } },
    { id: 'b', name: '乙', isMe: true, submitted: true, answers: { [keys[1]]: 'tentative', [keys[2]]: 'tentative', [keys[3]]: 'busy' } },
    { id: 'c', name: '丙', isMe: false, submitted: false, answers: {} },
  ] }
  const details = summarizeDates(poll)
  assert.equal(details[0].status, 'unanswered')
  assert.equal(details[0].unanswered, 1)
  assert.equal(details[0].total, 2)
  assert.equal(details[4].status, 'unanswered')
  assert.deepEqual(getRecommendations(details).dates.map(date => date.key), [keys[1], keys[2]])
  poll.members[1].answers[keys[0]] = 'free'
  assert.equal(getRecommendations(summarizeDates(poll)).kind, 'all-free')
  assert.equal(summarizeDates(poll)[0].status, 'free')
  assert.equal(summarizeDates({ ...poll, members: [] })[0].status, 'unanswered')
  assert.equal(getRecommendations(summarizeDates({ ...poll, members: [] })).kind, 'none')
})


const { profileCounts } = require('../src/utils/home.ts')
const { buildCalendar, monthDays, shiftMonth, applyMonthShortcut, shortcutState, toggleDate, selectedDateChips, candidateRange, isDateKey } = require('../src/utils/calendar.ts')
const { validateCreatePoll } = require('../src/utils/create.ts')
const { ownAnswers, ownNotes } = require('../src/utils/results.ts')

const { createLocalRepository } = require('../src/services/local/repository.ts')
function freshRepository() { let value; return createLocalRepository({ read: () => structuredClone(value), write: next => { value = structuredClone(next) } }) }
test('home demo lists four independent polls with no scheduling state', async () => {
  const local = freshRepository()
  const items = await local.list()
  assert.equal(dataMode, 'local-demo')
  assert.deepEqual(profileCounts(items), { created: 1, joined: 3 })
  assert.deepEqual(items.map(item => item.code), ['284910', '613045', '409218', '752831'])
  assert.ok(items.every(item => !('status' in item) && !('finalizedLabel' in item)))
  items[0].previews[0].freeCount = 0
  assert.equal((await local.list())[0].previews[0].freeCount, 6)
})

test('six-digit codes remain strings with leading zeros and exact matches', async () => {
  const local = freshRepository()
  for (const code of ['284910', '000001']) assert.equal(isValidJoinCode(code), true)
  for (const code of ['', '12345', '1234567', '12a456', ' 284910']) assert.equal(isValidJoinCode(code), false)
  assert.equal((await local.findByCode('284910')).id, 'demo-284910')
  assert.equal(await local.findByCode('999999'), null)
  assert.equal((await local.findById('demo-613045')).code, '613045')
})

test('calendar handles leap years, correct weekday offsets and December/January rollover', () => {
  assert.equal(monthDays(2024, 2).length, 29)
  assert.equal(monthDays(2100, 2).length, 28)
  assert.equal(isDateKey('2026-02-29'), false)
  assert.equal(isDateKey('2024-02-29'), true)
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 })
  assert.deepEqual(shiftMonth(2027, 1, -1), { year: 2026, month: 12 })
  const cells = buildCalendar(2026, 12, ['2026-12-01'])
  assert.equal(cells.filter(cell => cell.empty).length, 2)
  assert.equal(cells[2].day, 1)
  assert.equal(cells[2].selected, true)
  assert.equal(cells[2].label, '2026年12月1日 周二')
})

test('month shortcuts toggle only the displayed month, keep past and cross-year picks', () => {
  const prior = ['2025-12-31', '2027-01-03']
  const weekends = applyMonthShortcut(2026, 12, prior, 'weekends')
  assert.equal(weekends.length, prior.length + 8)
  assert.equal(shortcutState(2026, 12, weekends).weekends, true)
  assert.deepEqual(applyMonthShortcut(2026, 12, weekends, 'weekends'), prior)
  const workdays = applyMonthShortcut(2026, 12, weekends, 'workdays')
  assert.equal(shortcutState(2026, 12, workdays).all, true)
  assert.deepEqual(applyMonthShortcut(2026, 12, workdays, 'workdays'), weekends)
  assert.deepEqual(applyMonthShortcut(2026, 12, workdays, 'all'), prior)
  assert.deepEqual(applyMonthShortcut(2026, 12, workdays, 'clear'), prior)
  assert.equal(applyMonthShortcut(2026, 12, prior, 'all').length, 33)
  assert.deepEqual(toggleDate(prior, '2025-12-31'), ['2027-01-03'])
  assert.match(selectedDateChips(prior, 2027)[0].label, /2025年/)
  assert.equal(candidateRange(prior), '2025年12月31日 – 2027年1月3日')
})

test('creation validates required fields, creates unique six-digit codes and exposes real local records', async () => {
  assert.match(validateCreatePoll({ title: '   ', note: '', candidateDates: [] }), /主题/)
  assert.match(validateCreatePoll({ title: '测试', note: '', candidateDates: [] }), /至少/)
  assert.match(validateCreatePoll({ title: '测试', note: '', candidateDates: ['2026-02-31'] }), /无效/)
  const before = await polls.list()
  const originalRandom = Math.random
  // Force the first proposal to collide with a fixture, then with the new poll.
  Math.random = () => (284910 - 100000 + 0.1) / 900000
  try {
    const input = { title: '  新建测试  ', note: '备注', candidateDates: ['2027-01-01', '2026-12-31', '2027-01-01'] }
    const first = await polls.create(input)
    const second = await polls.create(input)
    assert.ok(isValidJoinCode(first.code))
    assert.ok(isValidJoinCode(second.code))
    assert.notEqual(first.code, '284910')
    assert.notEqual(first.code, second.code)
    assert.notEqual(first.id, second.id)
    assert.equal(first.title, '新建测试')
    assert.deepEqual(first.candidateDates, ['2026-12-31', '2027-01-01'])
    assert.equal(first.submittedCount, 0)
    assert.equal(first.allFreeDays, 0)
    assert.equal((await polls.findByCode(first.code)).id, first.id)
    assert.equal((await polls.findById(second.id)).note, '备注')
    assert.equal((await polls.list()).length, before.length + 2)
    first.candidateDates.push('2027-01-02')
    assert.equal((await polls.findById(first.id)).candidateDates.length, 2)
  } finally { Math.random = originalRandom }
})

test('one answer per identity, append-only editor and cross-month rendering', async () => {
  const current = await polls.create({ title: '新活动', note: '', candidateDates: ['2026-12-31', '2027-01-02'] })
  const initial = await polls.getDetail(current.id)
  assert.equal(initial.submittedCount, 0)
  const saved = await saveCurrent(polls, current.id, { '2026-12-31': 'free' })
  assert.equal(saved.submittedCount, 1)
  assert.equal(saved.allFreeDays, 1)
  assert.equal(summarizeDates(saved)[1].status, 'unanswered')
  await saveCurrent(polls, current.id, { '2026-12-31': 'free' })
  assert.equal((await polls.getDetail(current.id)).members.length, 1)
  await assert.rejects(saveCurrent(polls, current.id, { '2027-12-31': 'free' }))
  await assert.rejects(editCurrent(polls, 'demo-284910', { title: '不能改', note: '', addedDates: [] }), /发起人/)
  const edited = await editCurrent(polls, current.id, { title: '修改主题', note: '备注', addedDates: ['2027-01-02', '2027-02-03', '2027-04-05'] })
  assert.equal(edited.title, '修改主题')
  assert.deepEqual(edited.candidateDates, ['2026-12-31', '2027-01-02', '2027-02-03', '2027-04-05'])
  assert.deepEqual(ownAnswers(edited), { '2026-12-31': 'free' })
  assert.equal(resultMonths(edited, summarizeDates(edited), 'vote', ownAnswers(edited)).length, 4)
  assert.equal((await polls.findByCode(current.code)).title, '修改主题')
  const cleared = await saveCurrent(polls, current.id, {})
  assert.equal(cleared.submittedCount, 0)
  assert.equal(cleared.allFreeDays, 0)
})

test('date notes are optional, validated, and do not count as availability answers', async () => {
  const current = await polls.create({ title: '备注规则', note: '活动备注', candidateDates: ['2027-01-01', '2027-01-02'] })
  const saved = await saveCurrent(polls, current.id, {}, { '2027-01-01': '稍后确认' })
  assert.equal(saved.submittedCount, 0)
  assert.equal(saved.allFreeDays, 0)
  assert.deepEqual(ownNotes(saved), { '2027-01-01': '稍后确认' })
  await assert.rejects(saveCurrent(polls, current.id, {}, { '2027-01-03': '无效日期' }))
  await assert.rejects(saveCurrent(polls, current.id, {}, { '2027-01-01': '长'.repeat(61) }))
  const answered = await saveCurrent(polls, current.id, { '2027-01-02': 'free' }, ownNotes(saved))
  assert.equal(answered.submittedCount, 1)
  assert.equal(summarizeDates(answered)[0].status, 'unanswered')
  assert.equal(summarizeDates(answered)[0].rows[0].people[0].note, undefined)
  assert.equal(answered.note, '活动备注')
})


test('Taro full local flow creates, joins as a simulated second identity, votes, reopens, edits and reloads the home card', async () => {
  const { STORAGE_KEY } = require('../src/services/local/storage-adapter.ts')
  const owner = await identity.getProfile()
  const home = mount(Home); home.onShow(); await tick()
  click(home, 'create-button')
  assert.equal(routes.at(-1), '/pages/create/index')
  const create = mount(Create)
  walk(create.render(), n => n.props.className === 'form-input' && n.props.maxlength === 32).props.onInput({ detail: { value: '全流程跨年活动' } })
  const calendar = walk(create.render(), n => n.type?.name === 'CandidateCalendar')
  calendar.props.onToggle('2026-12-31'); calendar.props.onToggle('2027-01-01')
  click(create, 'primary-button'); await tick()
  const id = new URLSearchParams(routes.at(-1).split('?')[1]).get('id')
  const created = await polls.getDetail(id)
  assert.equal(created.title, '全流程跨年活动')
  const ownerResults = mount(Results); ownerResults.onLoad({ id }); await tick()
  click(ownerResults, 'vote-main')
  const getCell = (h, key) => walk(h.render(), n => n.props.id === 'date-' + key)
  for (const key of created.candidateDates) getCell(ownerResults, key).props.onClick({})
  click(ownerResults, 'vote-main'); await tick()
  assert.equal((await polls.getDetail(id)).allFreeDays, 2)

  // This is a test-only storage identity swap, never a real login or remote session.
  const snapshot = taroStorage.getStorageSync(STORAGE_KEY)
  snapshot.identity = { id: 'test-t4-guest', nickname: '测试访客' }
  taroStorage.setStorageSync(STORAGE_KEY, snapshot)
  try {
    const guestHome = mount(Home); guestHome.onShow(); await tick()
    assert.equal(walk(guestHome.render(), n => n.type?.name === 'PollCard' && n.props.poll.id === id), undefined)
    click(guestHome, 'join-button')
    input(guestHome, 'code-input', created.code)
    failNavigate = true
    click(guestHome, 'confirm-button'); await tick()
    assert.match(find(guestHome, 'join-error').props.children, /已加入/)
    assert.equal((await polls.getDetail(id)).memberCount, 2)
    failNavigate = false
    click(guestHome, 'confirm-button'); await tick()
    assert.match(routes.at(-1), new RegExp(id))
    assert.equal((await polls.getDetail(id)).memberCount, 2)
    const guestResults = mount(Results); guestResults.onLoad({ id }); await tick()
    assert.equal(walk(guestResults.render(), n => n.props.className?.includes('edit-action')), undefined)
    assert.equal(walk(guestResults.render(), n => n.props.className === 'remove-answer'), undefined)
    click(guestResults, 'vote-main')
    getCell(guestResults, '2026-12-31').props.onClick({})
    getCell(guestResults, '2026-12-31').props.onClick({})
    click(guestResults, 'footer-primary'); await tick()
    const after = await polls.getDetail(id)
    assert.equal(after.submittedCount, 2); assert.equal(after.allFreeDays, 0)
    assert.equal(summarizeDates(after)[1].unanswered, 1)
    assert.deepEqual(getRecommendations(summarizeDates(after)).dates.map(d => d.key), ['2026-12-31'])
    const reopened = mount(Results); reopened.onLoad({ id }); await tick()
    click(reopened, 'vote-main')
    assert.match(getCell(reopened,'2026-12-31').props.className,/status-tentative/)
    assert.match(getCell(reopened,'2027-01-01').props.className,/status-unanswered/)

    const originalModal = taro.showModal
    try {
      let confirmRemoval
      taro.showModal = ({ title }) => {
        assert.equal(title, '移除我的答卷？')
        return new Promise(resolve => { confirmRemoval = confirm => resolve({ confirm }) })
      }
      click(guestResults, 'remove-answer')
      assert.equal((await polls.getDetail(id)).submittedCount, 2)
      confirmRemoval(false); await tick()
      assert.equal((await polls.getDetail(id)).answerVersion, after.answerVersion)

      click(guestResults, 'remove-answer')
      const newer = await saveCurrent(polls, id, { '2026-12-31': 'busy' }, { '2027-01-01': '另一处提交的备注' })
      confirmRemoval(true); await tick()
      assert.match(notices.at(-1), /答卷已更新/)
      assert.equal((await polls.getDetail(id)).answerVersion, newer.answerVersion)

      click(guestResults, 'remove-answer')
      confirmRemoval(true); await tick()
      const removed = await polls.getDetail(id)
      assert.deepEqual(ownAnswers(removed), {})
      assert.deepEqual(ownNotes(removed), {})
      assert.equal(removed.note, '')
      assert.equal(removed.memberCount, 2)
      assert.equal(removed.submittedCount, 1)
      assert.equal(removed.allFreeDays, 2)
      assert.deepEqual(summarizeDates(removed).map(day => [day.free, day.total]), [[1, 1], [1, 1]])
      assert.equal(walk(guestResults.render(), n => n.props.className === 'remove-answer'), undefined)
      assert.ok((await polls.list()).some(item => item.id === id && item.submittedCount === 1))
      assert.equal((await saveCurrent(polls, id, { '2026-12-31': 'tentative' }, { '2027-01-01': '次日待确认' })).submittedCount, 2)
    } finally { taro.showModal = originalModal }
  } finally {
    failNavigate = false
    const latest = taroStorage.getStorageSync(STORAGE_KEY); latest.identity = owner
    taroStorage.setStorageSync(STORAGE_KEY, latest)
  }
  const edit = mount(Results); edit.onLoad({ id }); await tick()
  click(edit, 'edit-action')
  const editCalendar = walk(edit.render(), n => n.type?.name === 'CandidateCalendar')
  editCalendar.props.onToggle('2026-12-30')
  click(edit, 'edit-submit'); await tick()
  const edited = await polls.getDetail(id)
  assert.deepEqual(edited.candidateDates, ['2026-12-30','2026-12-31','2027-01-01'])
  assert.equal(edited.members.find(m => m.name === '测试访客').notes['2027-01-01'], '次日待确认')
  home.onShow(); await tick()
  const card = walk(home.render(), n => n.type?.name === 'PollCard' && n.props.poll.id === id)
  assert.ok(card); assert.equal(card.props.poll.submittedCount,2)
  assert.equal(card.props.poll.allFreeDays,0)
})

test('Taro focus mode hides summary while retaining both action buttons without a note editor', async () => {
  const h = mount(Results); h.onLoad({ id: 'demo-284910' }); await tick()
  const summary = h.render()
  assert.ok(walk(summary, n => n.props.id === 'recommendation-card'))
  click(h, 'vote-main')
  const vote = h.render()
  assert.equal(walk(vote, n => n.props.className === 'overview'), undefined)
  assert.equal(walk(vote, n => n.props.className === 'details-section'), undefined)
  assert.equal(walk(vote, n => n.props.className?.includes('footer-share')), undefined)
  assert.ok(find(h, 'vote-main')); assert.ok(find(h, 'footer-primary'))
  assert.equal(walk(vote, n => n.props.className === 'note-chip-section'), undefined)
})

test('Taro project has three configured routes, local-only index policy, original icons and compact controls', () => {
  const path = require('node:path')
  const root = path.resolve(__dirname, '..')
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const config = read('src/app.config.ts')
  for (const route of ['home','create','results']) {
    assert.match(config, new RegExp('pages/' + route + '/index'))
    assert.ok(fs.existsSync(path.join(root, 'src/pages', route, 'index.tsx')))
    assert.ok(fs.existsSync(path.join(root, 'src/pages', route, 'index.css')))
  }
  assert.equal(JSON.parse(read('project.config.json')).miniprogramRoot, 'dist/')
  assert.match(config, /sitemapLocation: 'sitemap.json'/)
  assert.deepEqual(JSON.parse(read('src/sitemap.json')).rules, [{action:'disallow', page:'*'}])
  for (const icon of ['calendar-check-teal.svg', 'calendar-check-white.svg', 'add-white.svg', 'qr-teal.svg', 'edit-amber.svg', 'check-green.svg', 'calendar-muted.svg', 'calendar-teal.svg', 'person-muted.svg', 'person-teal.svg', 'chat-white.svg', 'badge-teal.svg', 'info-teal.svg', 'chevron-muted.svg', 'chevron-teal.svg']) {
    assert.ok(fs.existsSync(path.join(root,'src/assets/icons',icon)), icon)
  }
  assert.match(read('src/components/schedule-ui/index.tsx'), /<Button size="mini"/)
  const calendar = read('src/components/candidate-calendar/index.tsx')
  assert.doesNotMatch(calendar, /<Button\b/)
  assert.match(calendar, /<View key=\{cell.key\}/)
  assert.equal(fs.existsSync(path.join(root,'miniprogram')),false)
})

test('results ignores an older detail response and preserves a draft during refresh', async () => {
  const first = await polls.create({ title: '过期活动', note: '', candidateDates: ['2027-01-01'] })
  const second = await polls.create({ title: '当前活动', note: '', candidateDates: ['2027-01-01'] })
  const getDetail = polls.getDetail
  const oldData = await getDetail(first.id)
  let finishOld
  polls.getDetail = id => id === first.id ? new Promise(resolve => { finishOld = () => resolve(oldData) }) : getDetail(id)
  try {
    const h = mount(Results)
    h.onLoad({ id: first.id })
    h.onLoad({ id: second.id }); await tick()
    finishOld(); await tick()
    assert.equal(find(h, 'poll-title').props.children, '当前活动')
    click(h, 'vote-main')
    const target = walk(h.render(), n => n.props.id === 'date-2027-01-01')
    target.props.onClick({})
    h.onShow(); await tick()
    assert.match(walk(h.render(), n => n.props.id === 'date-2027-01-01').props.className, /status-free/)
    assert.equal((await getDetail(second.id)).submittedCount, 0)
  } finally { polls.getDetail = getDetail }
})

test('home ignores an older list response after a newer refresh', async () => {
  const getHome = home.getHome
  const profile = await identity.getProfile()
  let finishOld
  home.getHome = () => new Promise(resolve => { finishOld = () => resolve({ profile, polls: [] }) })
  try {
    const h = mount(Home)
    h.onShow(); await tick()
    home.getHome = getHome
    h.onShow(); await tick()
    finishOld(); await tick()
    assert.ok(walk(h.render(), n => n.type?.name === 'PollCard' && n.props.poll.code === '284910'))
  } finally { home.getHome = getHome }
})

test('home shows cached cards during refresh and drops them when the session expires', async () => {
  const original = { ...home }
  const snapshot = await home.getHome()
  let rejectRefresh, expireSession, finishRefresh
  try {
    home.getCachedHome = () => snapshot
    home.getHome = expired => new Promise((resolve, reject) => {
      expireSession = expired
      finishRefresh = resolve
      rejectRefresh = reject
    })
    const h = mount(Home)
    const card = () => walk(h.render(), node => node.type?.name === 'PollCard')
    assert.ok(card())
    h.onShow()
    assert.ok(find(h, 'home-spinner'))
    assert.ok(card())
    rejectRefresh(Error('offline')); await tick()
    assert.ok(card())
    click(h, 'home-retry')
    expireSession()
    assert.equal(card(), undefined)
    assert.ok(find(h, 'home-spinner'))
    finishRefresh({ profile: snapshot.profile, polls: [] }); await tick()
    assert.equal(find(h, 'empty-state').props.children, '暂无统计表')
  } finally { Object.assign(home, original) }
})

test('remote home restores a scoped legacy session, caches its summary and clears it on expiration', async () => {
  const { createRemoteRepository } = require('../src/services/remote/repository.ts')
  const key = 'schedule-voter2.guest-token.v1'
  const token = 'a'.repeat(64)
  const nextToken = 'b'.repeat(64)
  const snapshot = await home.getHome()
  const requests = []
  let expired = false
  globalThis.PROJECT_DOMAIN = 'https://example.invalid'
  taro.setStorageSync(key, { token, homeScope: '' })
  taro.request = async ({ url, header }) => {
    const route = new URL(url).pathname
    requests.push(route)
    if (route === '/api/profile/guest') return { statusCode: 200, data: { status: 'success', data: { token: nextToken } } }
    if (header.Authorization === 'Bearer ' + token && expired) return { statusCode: 401 }
    const data = expired ? { profile: { id: 'new-guest', nickname: '新访客' }, polls: [] } : snapshot
    return { statusCode: 200, data: { status: 'success', data } }
  }
  try {
    const repository = createRemoteRepository()
    assert.equal(repository.getCachedHome(), undefined)
    assert.deepEqual(await repository.getHome(), snapshot)
    assert.deepEqual(requests, ['/api/profile/home'])
    const cached = createRemoteRepository().getCachedHome()
    assert.equal(cached.profile.nickname, snapshot.profile.nickname)
    assert.equal(cached.polls[0].id, snapshot.polls[0].id)
    assert.equal('candidateDates' in cached.polls[0], false)
    assert.equal('note' in cached.polls[0], false)
    expired = true
    let cleared = false
    await repository.getHome(() => { cleared = repository.getCachedHome() === undefined })
    assert.equal(cleared, true)
    assert.equal(repository.getCachedHome().profile.id, 'new-guest')
    assert.deepEqual(requests.slice(1), ['/api/profile/home', '/api/profile/guest', '/api/profile/home'])
  } finally {
    taro.removeStorageSync(key)
    taro.removeStorageSync('schedule-voter2.session.v2:')
    delete taro.request
    delete globalThis.PROJECT_DOMAIN
  }
})

test('share card joins and loads only the target poll in one repository call', async () => {
  const services = require('../src/services/poll.ts')
  const original = { dataMode: services.dataMode, joinDetail: polls.joinDetail, getDetail: polls.getDetail, getHome: home.getHome }
  const target = await polls.getDetail('demo-284910')
  const calls = []
  try {
    services.dataMode = 'remote'
    polls.joinDetail = async code => { calls.push(code); return target }
    polls.getDetail = async id => { calls.push(id); return target }
    home.getHome = async () => { calls.push('home'); return { polls: [], profile: {} } }
    const h = mount(Results)
    h.onLoad({ invite: '284910' }); await tick()
    assert.equal(find(h, 'poll-title').props.children, target.title)
    assert.deepEqual(calls, ['284910'])
  } finally {
    services.dataMode = original.dataMode
    polls.joinDetail = original.joinDetail
    polls.getDetail = original.getDetail
    home.getHome = original.getHome
  }
})

test('code and create navigation use one-time opening detail and refresh on later visits', async () => {
  const target = await polls.getDetail('demo-284910')
  const original = { join: polls.join, create: polls.create, take: polls.takeOpeningDetail,
    discard: polls.discardOpeningDetail, detail: polls.getDetail }
  const opens = new Map()
  const requests = []
  const stage = key => { opens.set(key, target); return { ...target, openingKey: key } }
  const route = () => Object.fromEntries(new URLSearchParams(routes.at(-1).split('?')[1]))
  try {
    polls.join = async () => stage('joined')
    polls.create = async () => { requests.push('create'); return stage('created') }
    polls.takeOpeningDetail = (id, key) => {
      const detail = opens.get(key)
      opens.delete(key)
      return detail?.id === id ? detail : undefined
    }
    polls.discardOpeningDetail = key => opens.delete(key)
    polls.getDetail = async id => { requests.push(id); return target }

    const homepage = mount(Home)
    click(homepage, 'join-button')
    input(homepage, 'code-input', '284910')
    click(homepage, 'confirm-button'); await tick()
    const joinedRoute = route()
    assert.deepEqual(joinedRoute, { id: target.id, opening: 'joined' })
    const joined = mount(Results)
    joined.onLoad(joinedRoute)
    assert.equal(find(joined, 'poll-title').props.children, target.title)
    joined.onShow(); await tick()
    assert.deepEqual(requests, [])
    joined.onShow(); await tick()
    assert.deepEqual(requests, [target.id])

    const reopened = mount(Results)
    reopened.onLoad(joinedRoute); await tick()
    assert.deepEqual(requests, [target.id, target.id])

    const create = mount(Create)
    input(create, 'form-input', '测试建表跳转')
    walk(create.render(), n => n.type?.name === 'CandidateCalendar').props.onToggle('2027-01-01')
    click(create, 'primary-button'); await tick()
    const createdRoute = route()
    assert.deepEqual(createdRoute, { id: target.id, mode: 'vote', opening: 'created' })
    const created = mount(Results)
    created.onLoad(createdRoute)
    assert.ok(find(created, 'vote-main'))
    assert.equal(walk(created.tree, n => n.props.className === 'overview'), undefined)
    created.onShow(); await tick()
    assert.deepEqual(requests, [target.id, target.id, 'create'])

    const retry = mount(Create)
    input(retry, 'form-input', '测试失败重试')
    walk(retry.render(), n => n.type?.name === 'CandidateCalendar').props.onToggle('2027-01-01')
    failRedirect = true
    click(retry, 'primary-button'); await tick()
    assert.equal(opens.size, 0)
    failRedirect = false
    click(retry, 'primary-button'); await tick()
    assert.deepEqual(route(), { id: target.id, mode: 'vote' })
    const afterRetry = mount(Results)
    afterRetry.onLoad(route()); await tick()
    assert.deepEqual(requests, [target.id, target.id, 'create', 'create', target.id])
  } finally {
    failRedirect = false
    polls.join = original.join
    polls.create = original.create
    polls.takeOpeningDetail = original.take
    polls.discardOpeningDetail = original.discard
    polls.getDetail = original.detail
  }
})

test('shared back navigation pops to an existing home and relaunches a direct route', async () => {
  const { backToHome } = require('../src/services/platform/navigation.ts')
  const getCurrentPages = taro.getCurrentPages
  const getEnv = taro.getEnv
  try {
    taro.getEnv = () => "WEAPP"
    taro.getCurrentPages = () => [{ route: '/pages/home/index' }, { route: 'pages/create/index' }, { route: 'pages/results/index' }]
    await backToHome()
    assert.equal(routes.at(-1), 2)
    taro.getCurrentPages = () => [{ route: 'pages/results/index' }]
    await backToHome()
    assert.equal(routes.at(-1), '/pages/home/index')
    taro.getEnv = () => 'WEB'
    taro.getCurrentPages = () => [{ route: 'pages/home/index' }, { route: 'pages/results/index' }]
    await backToHome()
    assert.equal(routes.at(-1), '/pages/home/index')
  } finally { taro.getCurrentPages = getCurrentPages; taro.getEnv = getEnv }
})

test('WeChat creation opens a persisted poll when the leave alert bridge settles without calling complete', async () => {
  const getEnv = taro.getEnv
  const disableAlertBeforeUnload = taro.disableAlertBeforeUnload
  taro.getEnv = () => 'WEAPP'
  const before = (await polls.list()).length
  try {
    const missingCallback = () => new Promise(() => {})
    for (const disable of [
      async () => {},
      async () => { throw new Error('alert bridge unsupported') },
      missingCallback,
    ]) {
      taro.disableAlertBeforeUnload = disable
      const h = mount(Create)
      input(h, 'form-input', '项目复盘同步会')
      const calendar = walk(h.render(), n => n.type?.name === 'CandidateCalendar')
      calendar.props.onToggle('2026-07-01')
      const routeCount = routes.length
      click(h, 'primary-button'); await tick()
      if (disable === missingCallback) await new Promise(resolve => setTimeout(resolve, 550))
      assert.equal(routes.length, routeCount + 1)
      assert.match(routes.at(-1), /pages\/results\/index\?id=/)
      const id = new URLSearchParams(routes.at(-1).split('?')[1]).get('id')
      assert.equal((await polls.getDetail(id)).title, '项目复盘同步会')
    }
    assert.equal((await polls.list()).length, before + 3)
  } finally {
    taro.getEnv = getEnv
    taro.disableAlertBeforeUnload = disableAlertBeforeUnload
  }
})

test('returning WeChat profile check survives a failed refresh, only for the same login and only once', async () => {
  const services = require('../src/services/poll.ts')
  const original = { mode: services.dataMode, login: identity.linkWechat, home: { ...home }, env: taro.getEnv }
  const linked = { id: 'existing', nickname: '已有昵称', wechatLinked: true }
  const guest = { id: 'guest', nickname: '游客' }
  const setup = h => walk(h.render(), n => n.type?.name === 'ProfileSetup')
  try {
    services.dataMode = 'remote'
    taro.getEnv = () => 'WEAPP'
    taro.canIUse = () => true
    taro.requirePrivacyAuthorize = ({ success }) => success()
    taro.login = async () => ({ code: 'fixture' })
    identity.linkWechat = async () => ({ status: 'linked', profile: linked, firstLogin: false, conflictCount: 0 })
    for (const scenario of ['missing', 'complete', 'expired', 'other']) {
      let stage = 0, expire
      home.onSessionExpired = fn => { expire = fn; return () => { expire = null } }
      home.getHome = async () => {
        if (++stage === 1) return { profile: guest, polls: [] }
        if (stage === 2) throw Error('offline')
        const profile = scenario === 'other' ? { ...linked, id: 'other' }
          : scenario === 'complete' ? { ...linked, avatarRevision: 'image' } : linked
        return { profile, polls: [] }
      }
      const h = mount(Home, true)
      h.onShow(); await tick()
      walk(h.render(), n => n.props.className?.startsWith('tab ') && n.props.children?.some?.(c => c.props?.children === '我的')).props.onClick()
      click(h, 'login-button'); click(h, 'agreement-confirm'); await tick()
      assert.equal(find(h, 'identity-badge').props.children, '微信已登录')
      assert.equal(setup(h), undefined)
      if (scenario === 'expired') {
        expire()
        assert.equal(walk(h.render(), n => n.props.className === 'identity-badge'), undefined)
      }
      click(h, 'home-retry'); await tick()
      assert.equal(!!setup(h), scenario === 'missing', scenario)
      if (setup(h)) { setup(h).props.onClose(); await tick() }
      h.onShow(); await tick()
      assert.equal(setup(h), undefined)
      h.unmount()
      assert.equal(expire, null)
    }
  } finally {
    services.dataMode = original.mode
    identity.linkWechat = original.login
    Object.assign(home, original.home)
    taro.getEnv = original.env
    delete taro.login; delete taro.canIUse; delete taro.requirePrivacyAuthorize
  }
})

test('create retries reuse a request ID and an expired identity requires explicit confirmation', async () => {
  const original = { create: polls.create, onExpire: home.onSessionExpired, profile: identity.getProfile, modal: taro.showModal }
  let expire, confirmed = false
  const requests = []
  try {
    home.onSessionExpired = fn => { expire = fn; return () => { expire = null } }
    identity.getProfile = async () => ({ id: 'new', nickname: '临时访客' })
    taro.showModal = async () => ({ confirm: confirmed })
    polls.create = async input => { requests.push(input); throw Error('response lost') }
    const h = mount(Create, true)
    input(h, 'form-input', '测试建表')
    walk(h.render(), n => n.type?.name === 'CandidateCalendar').props.onToggle('2030-02-11')
    click(h, 'primary-button'); await tick()
    click(h, 'primary-button'); await tick()
    assert.match(requests[0].requestId, /^[A-Za-z0-9_-]{8,80}$/)
    assert.equal(requests[0].requestId, requests[1].requestId)
    input(h, 'form-input', '用户改了主题')
    click(h, 'primary-button'); await tick()
    assert.notEqual(requests[1].requestId, requests[2].requestId)
    expire()
    click(h, 'primary-button'); await tick()
    assert.equal(requests.length, 3)
    assert.equal(find(h, 'form-input').props.value, '用户改了主题')
    confirmed = true
    click(h, 'primary-button'); await tick()
    assert.equal(requests.length, 4)
    h.unmount()
  } finally {
    polls.create = original.create; home.onSessionExpired = original.onExpire
    identity.getProfile = original.profile; taro.showModal = original.modal
  }
})

test('expiry hides the open results page and rejects a pending detail refresh', async () => {
  const original = { getDetail: polls.getDetail, onExpire: home.onSessionExpired }
  let expire, finish
  try {
    home.onSessionExpired = fn => { expire = fn; return () => { expire = null } }
    const poll = await polls.getDetail('demo-284910')
    const h = mount(Results, true)
    h.onLoad({ id: poll.id }); await tick()
    assert.ok(find(h, 'poll-title'))
    polls.getDetail = () => new Promise(resolve => { finish = resolve })
    h.onShow()
    expire()
    finish(poll); await tick()
    assert.equal(walk(h.render(), n => n.props.className?.includes('poll-title')), undefined)
    assert.ok(walk(h.render(), n => typeof n.props.children === 'string' && n.props.children.includes('会话已失效')))
    h.unmount()
  } finally { polls.getDetail = original.getDetail; home.onSessionExpired = original.onExpire }
})
