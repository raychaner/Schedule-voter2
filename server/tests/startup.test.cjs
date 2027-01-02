const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { mkdtemp, rm, writeFile } = require('node:fs/promises')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createInterface } = require('node:readline')
const test = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')
const { startPostgrestFixture } = require('./postgrest-fixture.cjs')

const PRELOAD = `
const childProcess = require('node:child_process')
const Module = require('node:module')
const execFile = childProcess.execFile
const execSync = childProcess.execSync
const loadModule = Module._load
const fetch = globalThis.fetch

childProcess.execFile = (file, args, options, callback) => {
  if (file !== 'python3') return execFile(file, args, options, callback)
  process.once('message', ({ values, failed }) => {
    if (failed) {
      const error = Object.assign(new Error('fixture-private-sdk-error'), { killed: true })
      callback(error, '', 'fixture-private-sdk-stderr')
    } else {
      callback(null, JSON.stringify(values), '')
    }
  })
  process.send({ type: 'sdk-call', timeout: options.timeout, killSignal: options.killSignal })
}

childProcess.execSync = (command, options) => {
  if (command.startsWith('python3 -c')) {
    process.send({ type: 'sync-sdk-call' })
    throw new Error('unexpected synchronous SDK load')
  }
  return execSync(command, options)
}

Module._load = (id, ...args) => {
  if (id === 'sharp') process.send({ type: 'sharp-loaded' })
  return loadModule(id, ...args)
}

globalThis.fetch = (input, ...args) => {
  if (input instanceof URL && input.hostname === 'api.weixin.qq.com') {
    process.send({ type: 'wechat-exchange' })
    return Promise.resolve(Response.json({ errcode: 40163 }))
  }
  return fetch(input, ...args)
}
`

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

async function waitFor(findValue, message) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const found = await findValue()
    if (found) return found
    await delay(50)
  }
  assert.fail(message)
}

async function databaseEnv(t) {
  const { server } = startPostgrestFixture()
  const port = await listen(server)
  t.after(() => new Promise(resolve => server.close(resolve)))
  return {
    COZE_SUPABASE_URL: `http://127.0.0.1:${port}`,
    COZE_SUPABASE_ANON_KEY: randomBytes(32).toString('hex'),
    COZE_SUPABASE_SERVICE_ROLE_KEY: randomBytes(32).toString('hex'),
  }
}

async function launchBackend(t, { env = {}, dotenv = {} } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'schedule-voter-startup-'))
  const preloadPath = join(cwd, 'preload.cjs')
  await writeFile(preloadPath, PRELOAD)
  if (Object.keys(dotenv).length) {
    await writeFile(join(cwd, '.env'), Object.entries(dotenv).map(([key, value]) => `${key}=${value}\n`).join(''))
  }

  const reservation = createServer()
  const port = await listen(reservation)
  await new Promise(resolve => reservation.close(resolve))
  const child = fork(join(__dirname, '../dist/main.js'), ['-p', String(port)], {
    cwd,
    env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, ...env },
    execArgv: ['--require', preloadPath],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const exited = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
    await rm(cwd, { recursive: true, force: true })
  })

  const messages = []
  const timings = []
  const logs = []
  child.on('message', message => messages.push(message))
  createInterface({ input: child.stdout }).on('line', line => {
    logs.push(line)
    if (line.startsWith('{')) timings.push(JSON.parse(line))
  })
  createInterface({ input: child.stderr }).on('line', line => logs.push(line))
  const request = (route, options) => fetch(`http://127.0.0.1:${port}/api${route}`, options)
  await waitFor(() => request('/health').then(response => response.ok, () => false), 'health endpoint did not start')
  return { child, messages, timings, logs, request }
}

function jsonPost(body, token) {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  }
}

test('guest requests and health work while the optional WeChat variables are loading', async t => {
  const dbEnv = await databaseEnv(t)
  const { child, messages, timings, logs, request } = await launchBackend(t, { env: dbEnv })
  const sdkCall = await waitFor(() => messages.find(message => message.type === 'sdk-call'), 'startup never requested platform variables')
  assert.equal(sdkCall.timeout, 8000)
  assert.equal(sdkCall.killSignal, 'SIGKILL')
  assert.ok(timings.some(entry => entry.event === 'startup_db_module_loaded'))
  assert.equal(timings.some(entry => entry.event === 'platform_env_load'), false)
  assert.equal((await request('/hello')).status, 404)

  const guest = await request('/profile/guest', jsonPost({}))
  assert.equal(guest.status, 200)
  const { data: { token } } = await guest.json()
  const first = await waitFor(() => timings.find(entry => entry.event === 'business_request'), 'first business request timing is missing')
  assert.equal(first.first, true)
  assert.equal(first.route, '/api/profile/guest')
  assert.equal(first.dbCalls, 1)
  assert.equal(messages.some(message => message.type === 'sharp-loaded'), false)

  const login = request('/profile/wechat', jsonPost({ code: 'fixture-private-login-code' }, token))
  const wechatSecret = randomBytes(32).toString('hex')
  child.send({ values: { WECHAT_APP_ID: 'fixture-app-id', WECHAT_APP_SECRET: wechatSecret } })
  assert.equal((await login).status, 400)
  assert.equal(messages.filter(message => message.type === 'sdk-call').length, 1)
  assert.equal(messages.some(message => message.type === 'wechat-exchange'), true)
  for (const value of [...Object.values(dbEnv), token, 'fixture-private-login-code', wechatSecret]) {
    assert.equal(logs.join('\n').includes(value), false)
  }
})

test('database API fails closed after a platform timeout and recovers through a single retry', async t => {
  const dbEnv = await databaseEnv(t)
  const { child, messages, timings, logs, request } = await launchBackend(t)
  await waitFor(() => messages.find(message => message.type === 'sdk-call'), 'startup never requested platform variables')
  const pending = [
    request('/polls/by-code/fixture-private-invite'),
    request('/profile/guest', jsonPost({})),
  ]
  await delay(550)
  assert.equal((await request('/health')).status, 200)
  child.send({ failed: true })
  assert.deepEqual((await Promise.all(pending)).map(response => response.status), [503, 503])
  assert.equal((await request('/profile/home')).status, 503)
  assert.equal(messages.filter(message => message.type === 'sdk-call').length, 1)
  const slow = await waitFor(() => timings.find(entry => entry.route === '/api/polls/by-code/:code'), 'slow request timing is missing')
  assert.equal(slow.statusCode, 503)
  assert.equal(slow.dbCalls, 0)
  assert.ok(slow.durationMs >= 500)
  assert.ok(timings.some(entry => entry.event === 'platform_env_load' && entry.outcome === 'timeout'))

  await delay(5100)
  const retried = await Promise.all([
    request('/profile/guest', jsonPost({})).then(response => response.status),
    request('/profile/guest', jsonPost({})).then(response => response.status),
    waitFor(() => messages.filter(message => message.type === 'sdk-call').length === 2, 'platform load did not retry')
      .then(() => child.send({ values: dbEnv })),
  ])
  assert.deepEqual(retried.slice(0, 2), [200, 200])
  assert.equal(messages.filter(message => message.type === 'sdk-call').length, 2)
  assert.equal(messages.some(message => message.type === 'sync-sdk-call'), false)
  for (const value of ['fixture-private-invite', 'fixture-private-sdk-error', 'fixture-private-sdk-stderr']) {
    assert.equal(logs.join('\n').includes(value), false)
  }
})

test('dotenv supplies local database settings and preserves explicitly empty WeChat settings', async t => {
  const dbEnv = await databaseEnv(t)
  const { messages, request } = await launchBackend(t, {
    env: { WECHAT_APP_ID: '', WECHAT_APP_SECRET: '' },
    dotenv: { ...dbEnv, WECHAT_APP_ID: 'fixture-app-id', WECHAT_APP_SECRET: randomBytes(32).toString('hex') },
  })

  const guest = await request('/profile/guest', jsonPost({}))
  assert.equal(guest.status, 200)
  const { data: { token } } = await guest.json()
  const form = await request('/profile/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${token}` },
    body: new URLSearchParams({ nickname: '本地测试' }),
  })
  assert.equal(form.status, 200)
  assert.equal((await form.json()).data.nickname, '本地测试')
  assert.equal((await request('/profile/wechat', jsonPost({ code: 'fixture-code' }, token))).status, 503)

  const maxAvatar = Buffer.alloc(4 * 1024 * 1024).toString('base64')
  assert.equal((await request('/profile/avatar', jsonPost({ image: maxAvatar }))).status, 401)
  assert.equal((await request('/profile/avatar', jsonPost({ image: 'a'.repeat(6 * 1024 * 1024) }))).status, 413)
  assert.equal(messages.some(message => message.type === 'sdk-call' || message.type === 'sync-sdk-call'), false)
})
