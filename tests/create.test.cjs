const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const { storageWx } = require('./storage-stub.cjs')
global.wx = storageWx

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  module._compile(outputText, filename)
}

const { buildCalendar, monthDays, shiftMonth, applyMonthShortcut, shortcutState, toggleDate, selectedDateChips, candidateRange, isDateKey } = require('../miniprogram/utils/calendar.ts')
const { validateCreatePoll } = require('../miniprogram/utils/create.ts')
const { polls, isValidJoinCode } = require('../miniprogram/services/poll.ts')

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

test('compact calendar controls avoid WeChat v2 native button width defaults', () => {
  const path = require('node:path')
  const root = path.resolve(__dirname, '../miniprogram')
  const calendar = fs.readFileSync(path.join(root, 'components/calendar/index.wxml'), 'utf8')
  const create = fs.readFileSync(path.join(root, 'pages/create/index.wxml'), 'utf8')
  const home = fs.readFileSync(path.join(root, 'pages/home/index.wxml'), 'utf8')
  assert.doesNotMatch(calendar, /<button\b/)
  assert.match(calendar, /<view\b[^>]*class="day /)
  for (const name of ['back-button', 'round-button', 'month-button', 'shortcut', 'topic-chip', 'month-cell', 'selected-chip']) {
    assert.match(create, new RegExp(`<view\\b[^>]*class="${name}(?:[ "]|$)`))
  }
  for (const wxml of [create, home]) {
    for (const match of wxml.matchAll(/<button\b[^>]*>/g)) assert.match(match[0], /size="mini"/)
  }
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

test('create page preserves form after save error, offers leave confirmation, and does not duplicate a saved poll after redirect failure', async () => {
  let config
  global.Page = value => { config = value }
  const redirects = [], notices = []
  let guard = false, wentBack = false, shouldFailRedirect = true
  global.wx = { ...storageWx,
    getWindowInfo: () => ({ statusBarHeight: 24, windowWidth: 390 }),
    getMenuButtonBoundingClientRect: () => ({ width: 87, top: 28, height: 32, left: 295 }),
    enableAlertBeforeUnload: () => { guard = true },
    disableAlertBeforeUnload: options => { guard = false; options.complete?.() },
    showToast: options => notices.push(options.title),
    redirectTo: options => { redirects.push(options.url); if (shouldFailRedirect) options.fail?.() },
    navigateBack: () => { wentBack = true },
  }
  require('../miniprogram/pages/create/index.ts')
  const page = { ...config, data: structuredClone(config.data), setData(change) { Object.assign(this.data, change) } }
  page.onLoad()
  assert.equal(page.data.dirty, false)
  await page.submit()
  assert.match(notices.at(-1), /主题/)
  page.inputTitle({ detail: { value: '测试活动' } })
  page.inputNote({ detail: { value: '测试备注' } })
  page.selectDate({ detail: { key: '2024-02-29' } })
  assert.equal(guard, true)
  page.requestBack()
  assert.equal(page.data.leaveModalOpen, true)
  page.closeLeave()
  assert.equal(page.data.leaveModalOpen, false)
  const create = polls.create
  polls.create = async () => { throw Error('simulated failure') }
  try { await page.submit() } finally { polls.create = create }
  assert.equal(page.data.title, '测试活动')
  assert.equal(page.data.note, '测试备注')
  assert.deepEqual(page.data.selectedDates, ['2024-02-29'])
  assert.equal(page.data.dirty, true)
  assert.equal(page.data.saving, false)
  const priorLength = (await polls.list()).length
  await page.submit()
  assert.equal(guard, false)
  assert.ok(page.data.savedId)
  assert.equal(page.data.saving, false)
  shouldFailRedirect = false
  await page.submit()
  assert.equal(redirects.length, 2)
  assert.equal(redirects[0], redirects[1])
  assert.equal((await polls.list()).length, priorLength + 1)
  const draft = { ...config, data: structuredClone(config.data), setData(change) { Object.assign(this.data, change) } }
  draft.onLoad(); draft.inputTitle({ detail: { value: '放弃测试' } }); draft.requestBack(); draft.discard()
  assert.equal(wentBack, true)
  assert.equal(guard, false)
  global.wx = storageWx
  delete global.Page
})

