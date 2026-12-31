/**
 * WeChat (weapp) runtime semantics for the new home cache + share entry.
 * The WeChat devtools simulator is not available in this sandbox, so this
 * exercises the same code paths with a wx-like storage and request layer.
 */
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')

const taroPath = path.resolve(__dirname, '../src/services/poll.ts')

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
  const raw = storage['schedule-voter2.guest-token.v1']
  assert.equal(typeof raw, 'object')
  assert.equal(raw.token, 'a'.repeat(64))

  // a fresh module instance (simulating an app restart) reads the same snapshot
  const services2 = loadServices()
  const cached2 = services2.home.getCachedHome()
  assert.ok(cached2, 'restart must restore the cached snapshot')
  assert.equal(cached2.profile.nickname, '微信昵称')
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
  const key = 'schedule-voter2.guest-token.v1'
  t.storage[key] = guest
  // Ensure both the repository selector and its session module are fresh.
  delete require.cache[require.resolve('../src/services/remote/repository.ts')]
  const services = loadServices()
  const profile = { id: 'linked-profile', nickname: '昵称' }
  const result = { status: 'linked', profile, token: linked, firstLogin: true, conflictCount: 0 }
  responses = {
    'POST /api/profile/wechat': { statusCode: 200, data: { status: 'success', data: result } },
  }
  await assert.rejects(() => services.identity.linkWechat('fixture-code'), /微信身份验证未完成/)
  assert.equal(t.storage[key], guest)
  profile.wechatLinked = true
  const success = await services.identity.linkWechat('fixture-code')
  assert.equal(success.profile.wechatLinked, true)
  assert.equal(t.storage[key], linked)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].header.Authorization, 'Bearer ' + guest)
  assert.deepEqual(calls[1].data, { code: 'fixture-code' })
})
