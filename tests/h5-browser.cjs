const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')

const base = 'http://127.0.0.1:39837/'
const build = path.resolve(process.env.H5_BUILD_DIR || 'dist-web')
const key = 'schedule-voter2.local.v1'
const route = (page, id) => base + '#/pages/' + page + '/index' + (id ? '?id=' + id : '')
const demo = 'demo-284910'
const viewport = { width: 390, height: 884 }
const vote = page => page.locator('.footer-primary:visible')
const cell = (page, date) => date ? page.locator('#date-' + date) : page.locator('.date-cell')
const snapshot = page => page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)).data, key)
const owner = (data, id) => data.polls.find(poll => poll.id === id).members.find(member => member.id === data.identity.id)

test.before(async () => {
  const browser = await chromium.launch({ channel: process.env.H5_BROWSER_CHANNEL || 'msedge', headless: true })
  try {
    const page = await browser.newPage({ viewport })
    await page.route('**/*', staticAsset)
    await page.goto(base)
    await page.locator('.poll-card, .home-retry').first().waitFor({ timeout: 10000 })
    assert.ok(await page.evaluate(k => localStorage.getItem(k) !== null, key),
      'H5 browser tests require a TARO_APP_DATA_MODE=local build')
  } finally { await browser.close() }
})

async function staticAsset(route) {
  const url = route.request().url()
  if (!url.startsWith(base)) return route.abort()
  const pathname = new URL(url).pathname
  if (pathname.startsWith('/api/')) return route.abort()
  const file = path.join(build, pathname === '/' ? 'index.html' : pathname)
  return route.fulfill({ path: file, headers: { 'Cache-Control': 'no-store' } })
}

async function openContext(t, options = {}) {
  const browser = await chromium.launch({ channel: process.env.H5_BROWSER_CHANNEL || 'msedge', headless: true })
  t.after(() => browser.close())
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN', ...options })
  ctx.setDefaultTimeout(15000)
  await ctx.route('**/*', staticAsset)
  return ctx
}

async function openPoll(page, id) {
  await page.goto(route('results', id))
  await vote(page).waitFor()
}

async function prepareCreate(page, title) {
  await page.goto(base)
  await page.locator('.create-button').click()
  await page.locator('.form-input input').first().fill(title)
  await page.locator('.day').first().click()
  await page.locator('.day').nth(3).click()
}

async function finishCreate(page) {
  await page.locator('.bottom-action .primary-button').click()
  await page.locator('.bottom-vote:visible').waitFor()
  assert.match(await page.locator('.header-title:visible').innerText(), /标注我的时间/)
  return new URLSearchParams(page.url().split('?')[1]).get('id')
}

async function enterVote(page) {
  await vote(page).click()
  await page.locator('.bottom-vote').waitFor()
}

test('H5 stale and near-simultaneous saves preserve the winner, draft and other polls', async t => {
  const ctx = await openContext(t)
  const a = await ctx.newPage()
  const b = await ctx.newPage()
  await prepareCreate(a, '双标签虚构活动')
  const id = await finishCreate(a)
  await openPoll(b, id)
  await enterVote(b)
  assert.equal(await a.evaluate(() => window.isSecureContext && !!navigator.locks), true)
  const dates = (await snapshot(a)).polls.find(poll => poll.id === id).candidateDates
  await cell(a, dates[0]).click()
  await vote(a).click()
  await a.locator('.recommendation').waitFor()
  await cell(b, dates[1]).click()
  await vote(b).click()
  const conflict = b.locator('.save-conflict')
  await conflict.waitFor()
  assert.match(await conflict.innerText(), /本页草稿仍在/)
  assert.match(await cell(b, dates[1]).getAttribute('class'), /status-free/)
  await vote(b).click()
  await conflict.waitFor()
  await a.reload({ waitUntil: 'domcontentloaded' })
  await a.locator('.bottom-vote:visible').waitFor()
  assert.deepEqual(owner(await snapshot(a), id).answers, { [dates[0]]: 'free' })
  assert.deepEqual(owner(await snapshot(a), id).notes, {})
  await b.locator('.back-button:visible').click()
  await b.locator('.stay-button').click()
  await conflict.waitFor()
  await b.locator('.back-button:visible').click()
  await b.locator('.discard-button').click()
  await b.locator('.recommendation').waitFor()
  assert.match(await cell(b, dates[0]).innerText(), /1\/1/)

  await enterVote(b)
  await cell(a, dates[0]).click()
  await cell(b, dates[0]).click()
  await cell(b, dates[0]).click()
  await Promise.all([vote(a).click(), vote(b).click()])
  const outcomes = await Promise.all([a, b].map(page => page.locator('.save-conflict,.recommendation').first().waitFor()
    .then(() => page.locator('.save-conflict').count())))
  assert.equal(outcomes[0] + outcomes[1], 1)
  assert.equal(owner(await snapshot(a), id).answers[dates[0]], outcomes[0] ? 'busy' : 'tentative')

  await Promise.all([prepareCreate(a, '同时新建甲'), prepareCreate(b, '同时新建乙')])
  const created = await Promise.all([finishCreate(a), finishCreate(b)])
  assert.notEqual(...created)
  const data = await snapshot(a)
  assert.deepEqual(data.polls.filter(poll => created.includes(poll.id)).map(poll => poll.title).sort(), ['同时新建乙', '同时新建甲'])
  assert.deepEqual(owner(data, id).notes, {})

  // Verify the no-Web-Locks branch never writes an existing snapshot.
  await b.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
  await openPoll(b, id)
  await b.reload({ waitUntil: 'domcontentloaded' })
  await vote(b).waitFor()
  assert.equal(await b.evaluate(() => !!navigator.locks), false)
  await enterVote(b)
  await cell(b, dates[1]).click()
  await vote(b).click()
  await b.getByText(/保存失败，标注已保留/).waitFor()
  assert.deepEqual(await snapshot(b), data)
  await prepareCreate(b, '无锁环境的虚构活动')
  await b.locator('.bottom-action .primary-button').click()
  const blocked = b.locator('.submit-error')
  assert.match(await blocked.innerText(), /支持 Web Locks/)
  assert.equal(await b.locator('.form-input input').first().inputValue(), '无锁环境的虚构活动')
  assert.deepEqual(await snapshot(b), data)
  t.diagnostic('same-context staggered overwrite blocked, simultaneous conflict, two simultaneous creations, and unsupported-lock write rejected')
})

test('H5 touch voting has no note editor and recovers from storage quota errors', async t => {
  const ctx = await openContext(t, { hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await openPoll(page, demo)
  await enterVote(page)
  const first = cell(page, '2026-12-31')
  const initial = await first.innerText()
  await first.tap()
  assert.notEqual(await first.innerText(), initial)
  assert.equal(await page.locator('.note-chip-section').count(), 0)

  await page.evaluate(storageKey => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, value) {
      if (k === storageKey && window.simulateQuota) throw new DOMException('fixture full', 'QuotaExceededError')
      return setItem.call(this, k, value)
    }
    window.simulateQuota = true
    window.holdWrite = navigator.locks.request(storageKey, () => new Promise(resolve => { window.releaseWrite = resolve }))
  }, key)
  await page.waitForFunction(() => typeof window.releaseWrite === 'function')
  await vote(page).click()
  await page.locator('.footer-primary.schedule-button-disabled').waitFor()
  assert.equal(await vote(page).evaluate(element => getComputedStyle(element).opacity), '0.6')
  await page.evaluate(() => window.releaseWrite())
  await page.getByText(/保存失败，标注已保留/).waitFor()
  assert.equal(await vote(page).evaluate(element => getComputedStyle(element).opacity), '1')
  assert.deepEqual(owner(await snapshot(page), demo).notes, {})
  await page.evaluate(() => { window.simulateQuota = false })
  await vote(page).click()
  await page.locator('.recommendation').waitFor()
  assert.deepEqual(owner(await snapshot(page), demo).notes, {})
  assert.ok(owner(await snapshot(page), demo).answers['2026-12-31'])
})

test('H5 sizing, navigation, cross-year copy and month tabs', async t => {
  const ctx = await openContext(t)
  await ctx.addInitScript(() => {
    // Capture Taro's copy payload without changing the host clipboard.
    document.execCommand = command => {
      if (command !== 'copy') return false
      window.copiedText = document.activeElement.value
      return true
    }
  })
  const page = await ctx.newPage()
  for (const width of [320, 390, 430, 768, 1024]) {
    await page.setViewportSize({ width, height: viewport.height })
    await openPoll(page, demo)
    const metrics = await page.evaluate(() => {
      const root = document.querySelector('#app')
      const grid = document.querySelector('.date-grid')
      const header = document.querySelector('.header-title')
      const footer = document.querySelector('.bottom-action')
      const metricsFor = selector => getComputedStyle(document.querySelector(selector))
      return {
        width: root.getBoundingClientRect().width,
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        title: parseFloat(getComputedStyle(header).fontSize),
        body: parseFloat(metricsFor('.recommendation .body-copy').fontSize),
        count: parseFloat(metricsFor('.cell-sub').fontSize),
        height: parseFloat(metricsFor('.vote-main').minHeight),
        orange: metricsFor('.vote-main').backgroundColor,
        footerColor: metricsFor('.footer-primary').backgroundColor,
        opacity: metricsFor('.footer-primary').opacity,
        footerWidth: footer.getBoundingClientRect().width,
      }
    })
    const designWidth = width >= 769 ? 375 : width
    assert.equal(metrics.columns, 7)
    assert.equal(metrics.width, designWidth)
    assert.equal(metrics.footerWidth, designWidth)
    assert.ok(Math.abs(metrics.title - 30 * designWidth / 750) < 0.06)
    assert.ok(Math.abs(metrics.body - 27 * designWidth / 750) < 0.06)
    assert.ok(Math.abs(metrics.height - 88 * designWidth / 750) < 0.08)
    assert.equal(metrics.orange, metrics.footerColor)
    assert.equal(metrics.opacity, '1')
    await cell(page).first().click()
    const popup = page.locator('.date-popover-card:visible')
    await popup.waitFor()
    const bounds = await popup.boundingBox()
    assert.ok(bounds.x >= (width - designWidth) / 2 - 1 && bounds.x + bounds.width <= (width + designWidth) / 2 + 1)
    await page.mouse.click((width - designWidth) / 2 + 9, 108)
    await popup.waitFor({ state: "hidden" })
    t.diagnostic(JSON.stringify({ viewport: width, ...metrics }))
  }

  await page.setViewportSize(viewport)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.back-button:visible').click()
  await page.locator('.poll-card:visible').first().waitFor()
  await page.locator('.poll-card:visible').first().click()
  await vote(page).waitFor()
  await page.locator('.back-button:visible').click()
  await page.locator('.poll-card:visible').first().waitFor()
  assert.match(page.url(), /#\/pages\/home\/index/)
  await page.goto(route('results', 'invalid-id'))
  await page.locator('.state-page').waitFor()
  await page.locator('.back-button:visible').click()
  await page.locator('.poll-card:visible').first().waitFor()
  await page.goto(route('create'))
  await page.locator('.back-button:visible').click()
  await page.locator('.poll-card:visible').first().waitFor()

  // Inject only fictional fixture data into this isolated browser context.
  await page.evaluate(storageKey => {
    const record = JSON.parse(localStorage.getItem(storageKey))
    const own = record.data.polls.find(poll => poll.id === 'demo-409218')
    const first = own.members.find(member => member.id === record.data.identity.id)
    own.candidateDates = ['2027-01-01', '2027-02-01', '2027-03-01', '2038-01-01']
    own.members = [first]
    first.answers = { '2027-01-01': 'free', '2038-01-01': 'free' }
    first.notes = {}
    localStorage.setItem(storageKey, JSON.stringify(record))
  }, key)
  await page.reload({ waitUntil: 'domcontentloaded' })
  const card = page.locator('.poll-card:visible').filter({ hasText: '409218' })
  assert.match(await card.innerText(), /2027\/1\/1[\s\S]+2038\/1\/1/)
  await card.click()
  await vote(page).waitFor()
  assert.match(await page.locator('.recommendation').innerText(), /2027年1月1日 周五、2038年1月1日 周五/)
  await page.locator('.recommendation').getByText('复制推荐').click()
  assert.match(await page.evaluate(() => window.copiedText), /2027年1月1日 周五、2038年1月1日 周五/)
  await page.locator('.month-tab').last().click()
  assert.equal(await cell(page, '2027-01-01').count(), 0)
  await cell(page, '2038-01-01').click()
  assert.match(await page.locator('.date-popover-card').innerText(), /2038年/)
  await page.mouse.click(9, 108)
  await enterVote(page)
  assert.equal(await cell(page, '2038-01-01').count(), 1)
  assert.equal(await page.locator('.note-chip-section').count(), 0)

  const systemBack = await ctx.newPage()
  await systemBack.goto(base)
  await systemBack.locator('.poll-card:visible').first().click()
  await vote(systemBack).waitFor()
  await systemBack.evaluate(() => history.back())
  await systemBack.locator('.poll-card:visible').first().waitFor()
})

test('H5 new form fits its card, then joins, restores a vote and appends a date', async t => {
  const ctx = await openContext(t, { hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await prepareCreate(page, '端到端虚构活动')
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: viewport.height })
    const aligned = await page.locator('.form-card').evaluate(card => {
      const bounds = card.getBoundingClientRect()
      const style = getComputedStyle(card)
      const left = bounds.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
      const right = bounds.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
      const inputs = Array.from(card.querySelectorAll('.form-input'))
      return inputs.length === 1 && inputs.every(input => {
        const outer = input.getBoundingClientRect()
        const style = getComputedStyle(input)
        return Math.abs(outer.left - left) < 1 && Math.abs(outer.right - right) < 1 &&
          parseFloat(style.borderLeftWidth) > 0 && parseFloat(style.borderRightWidth) > 0 &&
          style.backgroundColor !== 'rgba(0, 0, 0, 0)'
      })
    })
    assert.equal(aligned, true, 'input boxes fit the card at ' + width)
  }
  await page.setViewportSize(viewport)
  const id = await finishCreate(page)
  const created = (await snapshot(page)).polls.find(poll => poll.id === id)
  await page.locator('.back-button:visible').click()
  await page.locator('.recommendation').waitFor()
  await page.locator('.back-button:visible').click()
  await page.locator('.join-button:visible').click()
  await page.locator('.code-input input').fill(created.code)
  await page.locator('.confirm-button:visible').click()
  await vote(page).waitFor()

  await enterVote(page)
  const date = created.candidateDates[0]
  await cell(page, date).tap()
  await page.locator('.back-button:visible').click()
  await page.getByText('保存并返回', { exact: true }).click()
  await page.locator('.recommendation').waitFor()
  await page.locator('.back-button:visible').click()
  await page.locator('.poll-card:visible').filter({ hasText: created.code }).click()
  await page.locator('.recommendation').waitFor()
  assert.match(page.url(), new RegExp(id))

  await page.locator('.edit-action:visible').click()
  const editor = page.locator('.edit-modal')
  await editor.locator('.form-input input').first().fill('端到端已修改')
  await editor.locator('.day.locked').first().click()
  assert.equal(await editor.locator('.day.locked').count(), 2)
  await editor.locator('.day:not(.locked)').first().click()
  await page.setViewportSize({ width: 390, height: 550 })
  const save = editor.locator('.edit-submit')
  await save.waitFor()
  const button = await save.boundingBox()
  assert.ok(button.y >= 0 && button.y + button.height <= 550)
  await save.click()
  await editor.waitFor({ state: 'hidden' })
  const data = await snapshot(page)
  const updated = data.polls.find(poll => poll.id === id)
  assert.equal(updated.title, '端到端已修改')
  assert.equal(updated.note, '')
  assert.equal(updated.candidateDates.length, 3)
  assert.equal(updated.members.length, 1)
  assert.deepEqual(owner(data, id).answers, { [date]: 'free' })
  assert.deepEqual(owner(data, id).notes, {})
  t.diagnostic('creates and joins by code, keeps one member, saves via return choices, reopens the vote, changes activity metadata and adds a date')
})

test('H5 date popup moves with touch scrolling from inside and outside it', async t => {
  const ctx = await openContext(t, { hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await openPoll(page, demo)
  const first = cell(page, '2027-01-01')
  const second = cell(page, '2027-01-02')
  await first.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await first.tap()
  const popup = page.locator('.date-popover-card:visible')
  assert.match(await popup.innerText(), /2027年1月1日/)
  assert.equal(await page.locator('.date-popover-card').count(), 1)
  await second.tap()
  assert.match(await popup.innerText(), /2027年1月2日/)
  await popup.tap()
  assert.equal(await popup.isVisible(), true)

  const session = await ctx.newCDPSession(page)
  async function swipe(x, y) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let offset = 15; offset <= 90; offset += 15) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - offset }] })
      await page.waitForTimeout(30)
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  const before = await popup.boundingBox()
  const popupY = Math.min(viewport.height - 100, before.y + before.height / 2)
  assert.ok(popupY > before.y && popupY < before.y + before.height)
  await swipe(before.x + before.width / 2, popupY)
  await page.waitForTimeout(300)
  const insideMove = await popup.boundingBox()
  assert.ok(insideMove.y < before.y - 30)
  await swipe(8, 650)
  await page.waitForTimeout(300)
  assert.ok((await popup.boundingBox()).y < insideMove.y - 30)
  await page.touchscreen.tap(8, 120)
  await popup.waitFor({ state: 'hidden' })
})
