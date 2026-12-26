const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  module._compile(outputText, filename)
}
const { createLocalRepository } = require('../src/services/local/repository.ts')
const { ownAnswers, ownNotes, summarizeDates } = require('../src/utils/results.ts')
const { createDeviceStorage, STORAGE_KEY } = require('../src/services/local/storage-adapter.ts')

function disk() {
  let value, writes = 0
  return {
    failRead: false, failWrite: false,
    read() { if (this.failRead) throw Error('read failure'); return structuredClone(value) },
    write(next) { if (this.failWrite) throw Error('write failure'); value = structuredClone(next); writes++ },
    replace(next) { value = structuredClone(next) },
    get writes() { return writes },
  }
}
const input = { title: '跨年聚餐', note: '活动备注', candidateDates: ['2026-12-31', '2027-01-01'] }

test('cold start persists stable identity, new polls, changed fixtures, answers, notes and edits without re-seeding', async () => {
  const storage = disk()
  let repo = createLocalRepository(storage)
  const profile = await repo.getProfile()
  assert.equal((await repo.list()).length, 4)
  assert.equal(storage.writes, 1)
  const created = await repo.create(input)
  assert.equal(created.isDemo, false)
  await repo.saveAnswers(created.id, { '2026-12-31': 'free' }, { '2026-12-31': '晚上有空', '2027-01-01': '尚待确认' })
  await repo.edit(created.id, { title: '改期聚餐', note: '新活动备注', addedDates: ['2027-02-01'] })
  await repo.edit('demo-409218', { title: '已修改演示', note: '', addedDates: [] })
  await repo.rename('小雷')
  const writes = storage.writes
  repo = createLocalRepository(storage)
  assert.deepEqual(await repo.getProfile(), { id: profile.id, nickname: '小雷' })
  const items = await repo.list()
  assert.equal(items.length, 5)
  assert.equal(items.filter(p => p.isDemo).length, 4)
  assert.equal(storage.writes, writes)
  const saved = await repo.getDetail(created.id)
  assert.equal(saved.title, '改期聚餐')
  assert.equal(saved.note, '新活动备注')
  assert.deepEqual(saved.candidateDates, ['2026-12-31', '2027-01-01', '2027-02-01'])
  assert.deepEqual(ownAnswers(saved), { '2026-12-31': 'free' })
  assert.deepEqual(ownNotes(saved), { '2026-12-31': '晚上有空', '2027-01-01': '尚待确认' })
  assert.equal(saved.members[0].name, '小雷(我)')
  assert.equal(saved.submittedCount, 1)
  assert.equal(items[0].allFreeDays, 1)
  assert.equal((await repo.findByCode(created.code)).id, created.id)
  assert.equal((await repo.getDetail('demo-409218')).title, '已修改演示')
  await repo.saveAnswers(created.id, {}, {})
  const reset = await createLocalRepository(storage).getDetail(created.id)
  assert.equal(reset.submittedCount, 0)
  assert.equal(reset.members.length, 1)
  assert.deepEqual(ownNotes(reset), {})
})

test('separate simulated identities see only their own list; join is idempotent and owner permissions use IDs', async () => {
  const storage = disk()
  const owner = createLocalRepository(storage)
  const created = await owner.create(input)
  const ownerIdentity = await owner.getProfile()
  await owner.saveAnswers(created.id, { '2026-12-31': 'free', '2027-01-01': 'free' })
  // Simulates another actor against the same local snapshot. No UI account
  // switching and no cross-device authentication is claimed.
  const snapshot = storage.read()
  snapshot.identity = { id: 'test-second-guest', nickname: ownerIdentity.nickname }
  storage.replace(snapshot)
  let guest = createLocalRepository(storage)
  assert.equal((await guest.list()).length, 0)
  assert.equal((await guest.findByCode(created.code)).createdByMe, false)
  assert.equal((await guest.list()).length, 0)
  assert.equal(await guest.join('000000'), null)
  const beforeJoin = storage.read()
  storage.failWrite = true
  await assert.rejects(guest.join(created.code), /write failure/)
  assert.deepEqual(storage.read(), beforeJoin)
  storage.failWrite = false
  const joined = await guest.join(created.code)
  assert.equal(joined.memberCount, 2)
  assert.equal(joined.submittedCount, 1)
  assert.equal(joined.allFreeDays, 2)
  guest = createLocalRepository(storage)
  assert.equal((await guest.join(created.code)).memberCount, 2)
  assert.equal((await guest.list()).length, 1)
  await assert.rejects(guest.edit(created.id, { title: '无权编辑', note: '', addedDates: [] }), /发起人/)
  await guest.saveAnswers(created.id, { '2026-12-31': 'tentative' }, { '2026-12-31': '可能加班' })
  const answered = await guest.saveAnswers(created.id, { '2026-12-31': 'busy' })
  assert.equal(answered.memberCount, 2)
  assert.equal(answered.submittedCount, 2)
  assert.equal(answered.allFreeDays, 0)
  assert.equal(summarizeDates(answered)[1].unanswered, 1)
  assert.equal(answered.members.find(m => m.id === ownerIdentity.id).answers['2026-12-31'], 'free')
  assert.deepEqual(ownAnswers(answered), { '2026-12-31': 'busy' })
  await guest.rename('其他来宾')
  const back = storage.read()
  back.identity = ownerIdentity
  storage.replace(back)
  const ownerView = await createLocalRepository(storage).getDetail(created.id)
  assert.equal(ownerView.createdByMe, true)
  assert.equal(ownerView.creator, '我')
  assert.equal(ownerView.members.find(m => m.id === 'test-second-guest').name, '其他来宾')
})

test('failed writes leave the committed snapshot untouched and retry succeeds without duplicate creation', async () => {
  const storage = disk(), repo = createLocalRepository(storage)
  await repo.list()
  const original = storage.read()
  storage.failWrite = true
  await assert.rejects(repo.create(input), /write failure/)
  assert.deepEqual(storage.read(), original)
  storage.failWrite = false
  const created = await repo.create(input)
  const before = storage.read()
  storage.failWrite = true
  await assert.rejects(repo.saveAnswers(created.id, { '2026-12-31': 'free' }, { '2026-12-31': '备注' }))
  await assert.rejects(repo.edit(created.id, { title: '修改', note: '', addedDates: [] }))
  await assert.rejects(repo.rename('新昵称'))
  assert.deepEqual(storage.read(), before)
  storage.failWrite = false
  await assert.rejects(repo.rename('   '), /昵称/)
  await assert.rejects(repo.rename('长'.repeat(21)), /昵称/)
  assert.deepEqual(storage.read(), before)
  await repo.saveAnswers(created.id, { '2026-12-31': 'free' })
  assert.equal((await repo.list()).length, 5)
  assert.equal((await repo.getDetail(created.id)).submittedCount, 1)
})

test('invalid or unsupported stored data is preserved; retry after corrected storage works', async () => {
  const storage = disk(), repo = createLocalRepository(storage)
  await repo.list()
  const good = storage.read(), writes = storage.writes
  const duplicate = structuredClone(good)
  duplicate.polls[0].members.push(duplicate.polls[0].members[0])
  const invalid = structuredClone(good)
  invalid.polls[0].members[0].answers['9999-12-31'] = 'free'
  for (const bad of [null, '', { version: 999 }, duplicate, invalid]) {
    storage.replace(bad)
    await assert.rejects(repo.list(), /原数据已保留/)
    await assert.rejects(repo.create(input), /原数据已保留/)
    assert.deepEqual(storage.read(), bad)
    assert.equal(storage.writes, writes)
  }
  storage.replace(good)
  storage.failRead = true
  await assert.rejects(repo.list(), /read failure/)
  assert.equal(storage.writes, writes)
  storage.failRead = false
  assert.equal((await repo.list()).length, 4)
})

test('device adapter distinguishes missing storage from malformed empty data and survives repository reload', async () => {
  const values = new Map()
  const deviceStorage = createDeviceStorage({
    getStorageInfoSync: () => ({ keys: [...values.keys()] }),
    getStorageSync: key => values.get(key) ?? '',
    setStorageSync: (key, v) => values.set(key, structuredClone(v)),
  })
  const repo = createLocalRepository(deviceStorage)
  const created = await repo.create(input)
  assert.ok(values.has(STORAGE_KEY))
  assert.equal((await createLocalRepository(deviceStorage).findByCode(created.code)).id, created.id)
  values.set(STORAGE_KEY, '')
  await assert.rejects(repo.list(), /原数据已保留/)
  assert.equal(values.get(STORAGE_KEY), '')

})
