const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { storageWx } = require('./storage-stub.cjs')
global.wx = storageWx

// Transpile TypeScript in memory; no generated output inside the mini program.
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  module._compile(outputText, filename)
}

const { polls, dataMode, isValidJoinCode } = require('../miniprogram/services/poll.ts')
const { profileCounts } = require('../miniprogram/utils/home.ts')

test('home demo lists four independent polls with no scheduling state', async () => {
  const items = await polls.list()
  assert.equal(dataMode, 'local-demo')
  assert.deepEqual(profileCounts(items), { created: 1, joined: 3 })
  assert.deepEqual(items.map(item => item.code), ['284910', '613045', '409218', '752831'])
  assert.ok(items.every(item => !('status' in item) && !('finalizedLabel' in item)))
  items[0].previews[0].freeCount = 0
  assert.equal((await polls.list())[0].previews[0].freeCount, 6)
})

test('six-digit codes remain strings with leading zeros and exact matches', async () => {
  for (const code of ['284910', '000001']) assert.equal(isValidJoinCode(code), true)
  for (const code of ['', '12345', '1234567', '12a456', ' 284910']) assert.equal(isValidJoinCode(code), false)
  assert.equal((await polls.findByCode('284910')).id, 'demo-284910')
  assert.equal(await polls.findByCode('999999'), null)
  assert.equal((await polls.findById('demo-613045')).code, '613045')
})

test('home handlers switch tabs, validate missing codes and navigate to the matching route', async () => {
  let config
  global.Page = value => { config = value }
  const navigation = [], notices = []
  let modal, pendingNavigation
  let deferNavigation = false
  global.wx = { ...storageWx,
    getWindowInfo: () => ({ statusBarHeight: 24, windowWidth: 390 }),
    getMenuButtonBoundingClientRect: () => ({ width: 87, top: 28, height: 32, left: 295 }),
    navigateTo: options => { navigation.push(options.url); if (deferNavigation) pendingNavigation = options; else options.success?.() },
    showModal: options => { modal = options },
    showToast: options => notices.push(options.title),
  }
  require('../miniprogram/pages/home/index.ts')
  const page = { ...config, data: structuredClone(config.data), setData(change) { Object.assign(this.data, change) } }
  page.onLoad()
  await page.reloadPolls()
  assert.equal(page.data.navHeight, 40)
  assert.equal(page.data.visiblePolls.length, 4)
  page.switchTab({ currentTarget: { dataset: { tab: 'profile' } } })
  assert.equal(page.data.tab, 'profile')
  page.openJoin()
  await page.confirmJoin()
  assert.match(page.data.joinError, /6 位/)
  page.inputJoin({ detail: { value: '999999' } })
  await page.confirmJoin()
  assert.match(page.data.joinError, /未找到/)
  assert.equal(page.data.joinOpen, true)
  page.inputJoin({ detail: { value: '613045' } })
  await page.confirmJoin()
  assert.equal(page.data.joinOpen, false)
  assert.equal(navigation.at(-1), '/pages/results/index?id=demo-613045')
  assert.equal(page.data.joining, false)
  page.openJoin()
  page.inputJoin({ detail: { value: '613045' } })
  deferNavigation = true
  await page.confirmJoin()
  assert.equal(page.data.joining, true)
  const count = navigation.length
  await page.confirmJoin()
  assert.equal(navigation.length, count)
  pendingNavigation.fail()
  assert.equal(page.data.joining, false)
  assert.match(page.data.joinError, /已加入/)
  await page.reloadPolls()
  assert.equal(page.data.visiblePolls.length, 4)
  deferNavigation = false
  await page.confirmJoin()
  assert.equal(page.data.joinOpen, false)
  page.editNickname()
  assert.equal(modal.editable, true)
  await modal.success({ confirm: true, content: '  小雷  ' })
  assert.equal(page.data.nickname, '小雷')
  page.previewLogin()
  modal.success({ confirm: true })
  assert.equal(page.data.demoSignedIn, true)
  page.logout()
  assert.equal(page.data.demoSignedIn, false)
  await page.reloadPolls()
  assert.equal(page.data.nickname, '小雷')
  assert.equal(page.data.stats.joined, 3)
  assert.match(notices.join(','), /昵称已保存/)
  page.openCreate()
  assert.equal(navigation.at(-1), '/pages/create/index')
  global.wx = storageWx
  delete global.Page
})

test('all declared routes and custom components have complete native page files', () => {
  const root = path.resolve(__dirname, '../miniprogram')
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  for (const entry of [...app.pages, 'components/poll-card/index', 'components/calendar/index']) {
    for (const extension of ['.ts', '.json', '.wxml', '.wxss']) {
      assert.ok(fs.existsSync(path.join(root, entry + extension)), entry + extension)
    }
  }
  const icons = fs.readdirSync(path.join(root, 'assets/icons'))
  for (const file of ['calendar-check-teal.svg', 'calendar-check-white.svg', 'add-white.svg', 'qr-teal.svg', 'edit-amber.svg', 'check-green.svg', 'calendar-muted.svg', 'calendar-teal.svg', 'person-muted.svg', 'person-teal.svg', 'chat-white.svg', 'badge-teal.svg', 'info-teal.svg', 'chevron-muted.svg', 'chevron-teal.svg']) {
    assert.ok(icons.includes(file), file)
  }
})

