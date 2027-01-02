/**
 * WeChat (weapp) runtime semantics for the new home cache + share entry.
 * The WeChat devtools simulator is not available in this sandbox, so this
 * exercises the same code paths with a wx-like storage and request layer.
 */
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')

const taroPath = path.resolve(__dirname, '../src/services/poll.ts')
const remotePath = require.resolve('../src/services/remote/repository.ts')
const legacyKey = 'schedule-voter2.guest-token.v1'
const sessionKey = scope => 'schedule-voter2.session.v2:' + encodeURIComponent(scope)

function freshTaro(storage = {}) {
  const taro = {
    ENV_TYPE: { WEAPP: 'WEAPP', WEB: 'WEB' },
    getEnv: () => 'WEAPP',
    getStorageSync: (key) => (key in storage ? storage[key] : ''),
    setStorageSync: (key, value) => { storage[key] = value },
    removeStorageSync: (key) => { delete storage[key] },
    showToast: () => {},
    showModal: async () => ({ confirm: true }),
    navigateTo: async () => {},
  }
  return { taro, storage }
}

const fs = require('node:fs')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  })
  module._compile(outputText, filename)
}
require.extensions['.css'] = m => { m.exports = '' }
require.extensions['.svg'] = (m, filename) => { m.exports = { default: filename } }

const Module = require('module')
const originalLoad = Module._load
let taro = null
let storage = {}
let responses = {}
let calls = []

Module._load = function (request, parent, isMain) {
  if (request === '@tarojs/taro') return { __esModule: true, default: taro }
  if (request.includes('/network')) {
    return {
      Network: {
        downloadFile: async ({ url, header }) => {
          calls.push({ url, header, method: 'download' })
          const entry = responses[url]
          return typeof entry === 'function' ? entry() : entry
        },
        request: async ({ url, method, header, data }) => {
          calls.push({ url, method, header, data })
          const key = method + ' ' + url
          const entry = responses[key] || responses[url]
          if (!entry) return { statusCode: 404, data: { status: 'error', message: 'no fixture' } }
          return typeof entry === 'function' ? entry() : entry
        },
      },
    }
  }
  return originalLoad(request, parent, isMain)
}

function loadServices() {
  // The repository is chosen when this module is evaluated, so the build-time
  // constant has to be present before the require happens.
  globalThis.TARO_APP_DATA_MODE = 'remote'
  delete require.cache[taroPath]
  delete require.cache[remotePath]
  return require(taroPath)
}

test('weapp session storage keeps the cached home snapshot across reloads', async () => {
  const t = freshTaro()
  taro = t.taro
  storage = t.storage
  calls = []
  responses = {
    'POST /api/profile/guest': {
      statusCode: 200,
      data: { status: 'success', data: { token: 'a'.repeat(64) } },
    },
    'GET /api/profile/home': {
      statusCode: 200,
      data: {
        status: 'success',
        data: {
          profile: { id: 'wx-profile', nickname: '微信昵称', wechatLinked: true },
          polls: [{ id: 'p1', title: '缓存的统计表', creator: '发起人', createdByMe: true, submittedCount: 1, memberCount: 1, myAnswerSubmitted: true, allFreeDays: 1, previews: [] }],
        },
      },
    },
  }
  const services = loadServices()
  const home = await services.home.getHome()
  assert.equal(home.profile.nickname, '微信昵称')
  assert.equal(home.polls.length, 1)

  const cached = services.home.getCachedHome()
  assert.ok(cached, 'weapp storage must retain the snapshot for the next open')
  assert.equal(cached.profile.nickname, '微信昵称')
  assert.equal(cached.polls[0].title, '缓存的统计表')

  // the stored value is an object (wx storage accepts objects), not a JSON string
  const raw = storage[sessionKey('')]
  assert.equal(typeof raw, 'object')
  assert.equal(raw.token, 'a'.repeat(64))

  // a fresh module instance (simulating an app restart) reads the same snapshot
  const services2 = loadServices()
  const cached2 = services2.home.getCachedHome()
  assert.ok(cached2, 'restart must restore the cached snapshot')
  assert.equal(cached2.profile.nickname, '微信昵称')
  await services2.home.getHome()
  assert.equal(calls.filter(c => c.url === '/api/profile/guest').length, 1)
})

test('weapp share entry joins the target poll in one join-detail call', async () => {
  const t = freshTaro()
  taro = t.taro
  storage = t.storage
  calls = []
  responses = {
    'POST /api/profile/guest': { statusCode: 200, data: { status: 'success', data: { token: 'b'.repeat(64) } } },
    'POST /api/polls/join-detail': {
      statusCode: 200,
      data: {
        status: 'success',
        data: {
          id: 'poll-1', code: '123456', title: '分享的表', creator: '发起人', createdByMe: false,
          submittedCount: 1, memberCount: 2, myAnswerSubmitted: false, allFreeDays: 0, previews: [],
          note: '', candidateDates: ['2026-12-30'], members: [], dateTags: {}, answerVersion: 'v1',
        },
      },
    },
  }
  const services = loadServices()
  const detail = await services.polls.joinDetail('123456')
  assert.equal(detail.id, 'poll-1')
  const joinCalls = calls.filter(c => c.url.includes('join-detail'))
  assert.equal(joinCalls.length, 1, 'share entry must use exactly one join-detail call')
  assert.equal(joinCalls[0].header.Authorization, 'Bearer ' + 'b'.repeat(64))
  assert.equal(joinCalls[0].method, 'POST')
  assert.deepEqual(joinCalls[0].data, { code: '123456' })
  assert.ok(joinCalls[0].header && joinCalls[0].header.Authorization, 'the session token travels in the Authorization header')
  assert.ok(!calls.some(c => c.url.endsWith('/api/profile?') || c.url.endsWith('/api/profile')), 'share entry must not send a separate profile request')
})

test('weapp home refresh failure keeps the cached snapshot and allows retry', async () => {
  const t = freshTaro()
  taro = t.taro
  storage = t.storage
  calls = []
  let failNext = false
  responses = {
    'POST /api/profile/guest': { statusCode: 200, data: { status: 'success', data: { token: 'c'.repeat(64) } } },
    'GET /api/profile/home': () => {
      if (failNext) { failNext = false; return { statusCode: 500, data: { status: 'error', message: 'network down' } } }
      return { statusCode: 200, data: { status: 'success', data: { profile: { id: 'wx', nickname: '恢复昵称' }, polls: [] } } }
    },
  }
  const services = loadServices()

  // seed a snapshot
  await services.home.getHome()
  const cached = services.home.getCachedHome()
  assert.ok(cached)

  failNext = true
  // a failing refresh must not drop the cached snapshot
  await assert.rejects(() => services.home.getHome())
  assert.ok(services.home.getCachedHome(), 'a failed refresh must keep the cached snapshot')
  assert.equal(services.home.getCachedHome().profile.nickname, cached.profile.nickname)

  // retry succeeds and updates the cache
  const again = await services.home.getHome()
  assert.equal(again.profile.nickname, '恢复昵称')
  assert.equal(services.home.getCachedHome().profile.nickname, '恢复昵称')
})

test('weapp expired session clears the cached snapshot', async () => {
  const t = freshTaro()
  taro = t.taro
  storage = t.storage
  calls = []
  let expired = false
  let guestIssued = 0
  responses = {
    'POST /api/profile/guest': () => {
      guestIssued += 1
      return { statusCode: 200, data: { status: 'success', data: { token: String(guestIssued).repeat(64) } } }
    },
    'GET /api/profile/home': () => {
      if (expired) return { statusCode: 401, data: { status: 'error', message: 'session expired' } }
      return { statusCode: 200, data: { status: 'success', data: { profile: { id: 'wx', nickname: '游客' }, polls: [] } } }
    },
  }
  const services = loadServices()
  await services.home.getHome()
  assert.ok(services.home.getCachedHome())

  expired = true
  let expiredCallback = false
  // The first 401 is retried once with a fresh session; the second 401 ends it.
  await assert.rejects(() => services.home.getHome(() => { expiredCallback = true }))
  assert.equal(expiredCallback, true, 'the session expiry callback must fire')
  assert.equal(guestIssued, 2)
  assert.equal(services.home.getCachedHome(), undefined, 'an expired session must drop the cached snapshot')
})

test('published WeChat app refuses a local demo build, with no local snapshot writes', async () => {
  const t = freshTaro()
  taro = t.taro
  globalThis.TARO_APP_DATA_MODE = 'local'
  try {
    for (const version of ['release', 'unknown', 'develop', 'trial']) {
      taro.getAccountInfoSync = () => ({ miniProgram: { envVersion: version } })
      delete require.cache[taroPath]
      const services = require(taroPath)
      const blocked = version === 'release' || version === 'unknown'
      assert.equal(services.releaseDemoBlocked, blocked)
      assert.equal(services.dataMode, blocked ? 'remote' : 'local-demo')
      assert.equal(t.storage['schedule-voter2.local.v1'], undefined)
    }
    taro.getAccountInfoSync = () => { throw Error('unavailable') }
    delete require.cache[taroPath]
    assert.equal(require(taroPath).releaseDemoBlocked, true)
  } finally {
    globalThis.TARO_APP_DATA_MODE = 'remote'
    delete require.cache[taroPath]
  }
})

test('remote link stores a new session only after verified WeChat binding', async () => {
  const t = freshTaro()
  taro = t.taro
  calls = []
  const guest = 'a'.repeat(64), linked = 'b'.repeat(64)
  const key = sessionKey('')
  t.storage[key] = { token: guest, homeScope: '' }
  const services = loadServices()
  const profile = { id: 'linked-profile', nickname: '昵称' }
  const result = { status: 'linked', profile, token: linked, firstLogin: true, conflictCount: 0 }
  responses = {
    'POST /api/profile/wechat': { statusCode: 200, data: { status: 'success', data: result } },
  }
  await assert.rejects(() => services.identity.linkWechat('fixture-code'), /微信身份验证未完成/)
  assert.equal(t.storage[key].token, guest)
  profile.wechatLinked = true
  const success = await services.identity.linkWechat('fixture-code')
  assert.equal(success.profile.wechatLinked, true)
  assert.deepEqual(t.storage[key], { token: linked, homeScope: '' })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].header.Authorization, 'Bearer ' + guest)
  assert.deepEqual(calls[1].data, { code: 'fixture-code' })
})

const success = data => ({ statusCode: 200, data: { status: 'success', data } })
const snapshot = { profile: { id: 'test', nickname: '用户', wechatLinked: true }, polls: [] }

test('backend switch isolates home, share and avatar, and switching back restores the original account', async () => {
  const a = 'https://a.invalid', b = 'https://b.invalid'
  const old = 'a'.repeat(64), next = 'b'.repeat(64)
  const t = freshTaro({ [legacyKey]: { token: old, homeScope: a + '/', home: snapshot } })
  taro = t.taro
  calls = []
  responses = {
    '/api/profile/guest': success({ token: next }),
    '/api/profile/home': success(snapshot),
    '/api/polls/join-detail': success({ id: 'p' }),
    '/api/profile/avatar': { statusCode: 200, tempFilePath: 'demo' },
  }
  try {
    globalThis.PROJECT_DOMAIN = b
    const other = loadServices()
    assert.equal(other.home.getCachedHome(), undefined)
    await other.polls.joinDetail('123456')
    await require(remotePath).downloadAvatar('/api/profile/avatar')
    await other.home.getHome()
    assert.equal(calls[0].header.Authorization, undefined)
    assert.ok(calls.slice(1).every(c => c.header.Authorization === 'Bearer ' + next))
    assert.equal(t.storage[legacyKey].token, old)
    globalThis.PROJECT_DOMAIN = a
    const original = loadServices()
    assert.deepEqual(original.home.getCachedHome(), snapshot)
    await original.home.getHome()
    assert.equal(calls.at(-1).header.Authorization, 'Bearer ' + old)
    assert.equal(t.storage[sessionKey(b)].token, next)
    assert.equal(t.storage[legacyKey], undefined)
  } finally { delete globalThis.PROJECT_DOMAIN }
})

test('unscoped legacy tokens stay on device unless the original backend is explicitly pinned', async () => {
  const old = 'a'.repeat(64)
  const t = freshTaro({ [legacyKey]: old })
  taro = t.taro
  calls = []
  responses = { '/api/profile/guest': success({ token: 'b'.repeat(64) }), '/api/profile/home': success(snapshot) }
  try {
    globalThis.LEGACY_SESSION_ORIGIN = 'https://original.invalid'
    globalThis.PROJECT_DOMAIN = 'https://other.invalid'
    await loadServices().home.getHome()
    assert.equal(t.storage[legacyKey], old)
    assert.ok(calls.every(c => c.header.Authorization !== 'Bearer ' + old))
    globalThis.PROJECT_DOMAIN = globalThis.LEGACY_SESSION_ORIGIN
    await loadServices().home.getHome()
    assert.equal(calls.at(-1).header.Authorization, 'Bearer ' + old)
    assert.equal(t.storage[legacyKey], undefined)
  } finally { delete globalThis.LEGACY_SESSION_ORIGIN; delete globalThis.PROJECT_DOMAIN }
})

test('join 401 notifies mounted views, blocks stale writes and rejects a late home response', async () => {
  const t = freshTaro({ [sessionKey('')]: { token: 'c'.repeat(64), homeScope: '', home: snapshot } })
  taro = t.taro
  calls = []
  let release, notifications = 0
  responses = {
    '/api/profile/home': () => new Promise(resolve => { release = resolve }),
    '/api/polls/join': { statusCode: 401 },
    '/api/profile/guest': { statusCode: 503 },
  }
  const { home, polls, identity } = loadServices()
  const unsubscribe = home.onSessionExpired(() => notifications++)
  const pending = home.getHome()
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(polls.join('123456'), /会话已失效/)
  assert.equal(notifications, 1)
  assert.equal(home.getCachedHome(), undefined)
  release(success(snapshot))
  await assert.rejects(pending, /会话已失效/)
  await assert.rejects(home.getHome(), /无法建立访客会话/)
  await assert.rejects(identity.rename('新昵称'), /会话已失效/)
  assert.equal(calls.length, 3)
  responses['/api/profile/guest'] = success({ token: 'd'.repeat(64) })
  responses['/api/profile/home'] = success({ profile: { id: 'new', nickname: '游客' }, polls: [] })
  assert.equal((await home.getHome()).profile.id, 'new')
  assert.equal(calls.filter(call => call.url === '/api/polls/join').length, 1)
  unsubscribe()
  responses['/api/profile/avatar'] = { statusCode: 401 }
  await assert.rejects(require(remotePath).downloadAvatar('/api/profile/avatar'))
  assert.equal(notifications, 1)
  assert.equal(home.getCachedHome(), undefined)
})

test('a late 401 for the former guest cannot expire a verified WeChat session', async () => {
  const t = freshTaro({ [sessionKey('')]: { token: 'a'.repeat(64), homeScope: '' } })
  taro = t.taro
  let release, expired = false
  responses = {
    '/api/profile/home': () => new Promise(resolve => { release = resolve }),
    '/api/profile/wechat': success({ status: 'linked', profile: snapshot.profile, token: 'b'.repeat(64) }),
  }
  const { home, identity } = loadServices()
  home.onSessionExpired(() => { expired = true })
  const pending = home.getHome()
  await new Promise(resolve => setImmediate(resolve))
  await identity.linkWechat('fixture-code')
  release({ statusCode: 401 })
  await assert.rejects(pending)
  assert.equal(expired, false)
  assert.equal(t.storage[sessionKey('')].token, 'b'.repeat(64))
})

const openingDetail = {
  id: 'p1', code: '123456', title: '刚加入的活动', note: '', creator: '发起人', createdByMe: false,
  submittedCount: 1, memberCount: 1, myAnswerSubmitted: true, allFreeDays: 1, previews: [],
  candidateDates: ['2027-01-01'], dateTags: {}, answerVersion: '3',
  members: [{ id: 'me', name: '访客', isMe: true, submitted: true, answers: { '2027-01-01': 'free' } }],
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('create and code join offer their detail only for the intended first open', async () => {
  taro = freshTaro({ [sessionKey('')]: { token: 'a'.repeat(64), homeScope: '' } }).taro
  calls = []
  const created = { ...openingDetail, createdByMe: true, editVersion: '0' }
  responses = {
    'POST /api/polls': success(created),
    'POST /api/polls/join': success(openingDetail),
    'GET /api/polls/p1': success({ ...openingDetail, answerVersion: '4' }),
  }
  const { polls } = loadServices()
  const newPoll = await polls.create({ title: created.title, candidateDates: created.candidateDates })
  assert.ok(newPoll.openingKey)
  assert.equal(polls.takeOpeningDetail('p1', 'unrelated-key'), undefined)
  assert.deepEqual(polls.takeOpeningDetail('p1', newPoll.openingKey), created)
  assert.equal(polls.takeOpeningDetail('p1', newPoll.openingKey), undefined)

  const joined = await polls.join('123456')
  assert.ok(joined.openingKey)
  assert.equal(polls.takeOpeningDetail('another-poll', joined.openingKey), undefined)
  assert.equal(polls.takeOpeningDetail('p1', joined.openingKey), undefined)
  const reopening = await polls.join('123456')
  assert.deepEqual(polls.takeOpeningDetail('p1', reopening.openingKey), openingDetail)
  assert.deepEqual(calls.map(call => call.method + ' ' + call.url), ['POST /api/polls', 'POST /api/polls/join', 'POST /api/polls/join'])
  assert.equal((await polls.getDetail('p1')).answerVersion, '4')

  const { members: _members, dateTags: _tags, answerVersion: _version, ...legacy } = openingDetail
  responses['POST /api/polls/join'] = success(legacy)
  responses['POST /api/polls'] = success(legacy)
  assert.deepEqual(await polls.join('123456'), legacy)
  assert.deepEqual(await polls.create({ title: legacy.title, candidateDates: legacy.candidateDates }), legacy)
})

test('expired, discarded and old-session openings never supply detail', async () => {
  taro = freshTaro({ [sessionKey('')]: { token: 'a'.repeat(64), homeScope: '' } }).taro
  responses = {
    'POST /api/polls/join': success(openingDetail),
    'POST /api/profile/wechat': success({ status: 'linked', profile: snapshot.profile, token: 'b'.repeat(64) }),
    'POST /api/profile/logout': success(null),
    'POST /api/profile/guest': success({ token: 'c'.repeat(64) }),
    'GET /api/polls/p1': { statusCode: 401 },
  }
  const { identity, polls } = loadServices()
  const expiredOpening = await polls.join('123456')
  const originalNow = Date.now
  const now = Date.now()
  try {
    Date.now = () => now + 16_000
    assert.equal(polls.takeOpeningDetail('p1', expiredOpening.openingKey), undefined)
  } finally { Date.now = originalNow }

  const failedNavigation = await polls.join('123456')
  polls.discardOpeningDetail(failedNavigation.openingKey)
  assert.equal(polls.takeOpeningDetail('p1', failedNavigation.openingKey), undefined)

  const beforeLink = await polls.join('123456')
  await identity.linkWechat('fixture-code')
  assert.equal(polls.takeOpeningDetail('p1', beforeLink.openingKey), undefined)
  const beforeLogout = await polls.join('123456')
  await identity.logoutWechat()
  assert.equal(polls.takeOpeningDetail('p1', beforeLogout.openingKey), undefined)
  const before401 = await polls.join('123456')
  await assert.rejects(polls.getDetail('p1'), /会话已失效/)
  assert.equal(polls.takeOpeningDetail('p1', before401.openingKey), undefined)
})

test('versioned avatars deduplicate concurrent views, survive unmount and evict older unused files', async () => {
  taro = freshTaro({ [sessionKey('')]: { token: 'a'.repeat(64), homeScope: '' } }).taro
  calls = []
  const path = '/api/polls/p/members/m/avatar?v=old'
  const nextPath = '/api/polls/p/members/m/avatar?v=new'
  let finish
  responses = {
    [path]: () => new Promise(resolve => { finish = resolve }),
    [nextPath]: { statusCode: 200, tempFilePath: 'wxfile://new' },
  }
  loadServices()
  const { watchAvatar, getCachedAvatar, forgetAvatar } = require(remotePath)
  const sources = []
  watchAvatar(path, source => sources.push(source))()
  const unsubscribe = watchAvatar(path, source => sources.push(source))
  await tick()
  assert.equal(calls.length, 1)
  finish({ statusCode: 200, tempFilePath: 'wxfile://old' })
  await tick()
  assert.deepEqual(sources, ['wxfile://old'])
  unsubscribe()
  watchAvatar(path, source => sources.push(source))()
  assert.deepEqual(sources, ['wxfile://old', 'wxfile://old'])
  assert.equal(calls.length, 1)

  const unwatch = watchAvatar(nextPath, source => sources.push(source))
  await tick()
  assert.equal(getCachedAvatar(nextPath), 'wxfile://new')
  for (let i = 0; i < 60; i++) {
    const otherPath = `/api/polls/p/members/${i}/avatar?v=fixture-${i}`
    responses[otherPath] = { statusCode: 200, tempFilePath: `wxfile://${i}` }
    watchAvatar(otherPath, () => {})()
  }
  await tick()
  assert.equal(getCachedAvatar(path), undefined)
  assert.equal(getCachedAvatar(nextPath), 'wxfile://new')
  forgetAvatar(nextPath, 'wxfile://new')
  assert.equal(sources.at(-1), undefined)
  assert.equal(getCachedAvatar(nextPath), undefined)
  unwatch()
  watchAvatar(nextPath, () => {})()
  await tick()
  assert.equal(calls.filter(call => call.url === nextPath).length, 2)
})

test('profile avatar changes and session transitions revoke H5 URLs without accepting late downloads', async () => {
  taro = freshTaro({ [sessionKey('')]: { token: 'a'.repeat(64), homeScope: '', home: {
    ...snapshot, profile: { ...snapshot.profile, avatarRevision: 'old' },
  } } }).taro
  taro.getEnv = () => 'WEB'
  calls = []
  const ownPath = '/api/profile/avatar?v=old'
  const alias = '/api/polls/p/members/me/avatar?v=old'
  const member = '/api/polls/p/members/other/avatar?v=other'
  const pending = '/api/polls/p/members/pending/avatar?v=pending'
  const image = { statusCode: 200, data: new ArrayBuffer(2) }
  const revoked = [], observed = []
  let finish, created = 0
  responses = {
    [ownPath]: image, [alias]: image, [member]: image,
    [pending]: () => new Promise(resolve => { finish = resolve }),
    'POST /api/profile/avatar': success({ avatarRevision: 'new' }),
    'POST /api/profile/wechat': success({ status: 'linked', profile: snapshot.profile, token: 'b'.repeat(64) }),
    'POST /api/profile/logout': success(null),
    'POST /api/profile/guest': success({ token: 'c'.repeat(64) }),
    'GET /api/polls/p1': { statusCode: 401 },
  }
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  URL.createObjectURL = () => 'blob:fixture-' + ++created
  URL.revokeObjectURL = value => revoked.push(value)
  try {
    const { identity, polls } = loadServices()
    const { watchAvatar, getCachedAvatar } = require(remotePath)
    const watch = path => watchAvatar(path, source => observed.push([path, source]))
    watch(ownPath)(); watch(alias)(); watch(member)
    await tick()
    const originalMember = getCachedAvatar(member)
    const previous = [getCachedAvatar(ownPath), getCachedAvatar(alias)]
    await identity.updateAvatar('fixture-image')
    assert.deepEqual(revoked, previous)
    assert.equal(getCachedAvatar(member), originalMember)
    assert.equal(getCachedAvatar(alias), undefined)

    watch(pending)
    await tick()
    await identity.linkWechat('fixture-code')
    finish(image)
    await tick()
    assert.equal(created, 3)
    assert.equal(getCachedAvatar(pending), undefined)
    assert.equal(revoked.at(-1), originalMember)
    assert.deepEqual(observed.at(-1), [pending, undefined])

    watch(member)
    await tick()
    const linkedMember = getCachedAvatar(member)
    assert.notEqual(linkedMember, originalMember)
    assert.equal(calls.at(-1).header.Authorization, 'Bearer ' + 'b'.repeat(64))
    await identity.logoutWechat()
    assert.equal(revoked.at(-1), linkedMember)

    watch(member)
    await tick()
    const guestMember = getCachedAvatar(member)
    await assert.rejects(polls.getDetail('p1'), /会话已失效/)
    assert.equal(revoked.at(-1), guestMember)
    assert.equal(getCachedAvatar(member), undefined)
  } finally {
    URL.createObjectURL = original.create
    URL.revokeObjectURL = original.revoke
  }
})
