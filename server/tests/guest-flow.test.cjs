const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomBytes } = require('node:crypto')
const { createServer } = require('node:net')
const path = require('node:path')
const test = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')
const sharp = require('sharp')
const { startPostgrestFixture } = require('./postgrest-fixture.cjs')

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

test('remote API uses private guest sessions and counts only members with submitted availability', async t => {
  const { server, rows } = startPostgrestFixture()
  const dbPort = await listen(server)
  t.after(() => new Promise(resolve => server.close(resolve)))
  const reservation = createServer()
  const apiPort = await listen(reservation)
  await new Promise(resolve => reservation.close(resolve))
  const backend = spawn(process.execPath, [path.join(__dirname, '../dist/main.js'), '-p', String(apiPort)], {
    env: {
      ...process.env,
      COZE_SUPABASE_URL: `http://127.0.0.1:${dbPort}`,
      COZE_SUPABASE_ANON_KEY: randomBytes(32).toString('hex'),
      COZE_SUPABASE_SERVICE_ROLE_KEY: randomBytes(32).toString('hex'),
      WECHAT_APP_ID: '',
      WECHAT_APP_SECRET: '',
    },
    stdio: 'ignore',
  })
  t.after(() => backend.kill())

  const base = `http://127.0.0.1:${apiPort}/api`
  let ready = false
  for (let attempt = 0; attempt < 300 && !ready && backend.exitCode === null; attempt++) {
    ready = await fetch(`${base}/health`).then(response => response.ok, () => false)
    if (!ready) await delay(50)
  }
  assert.ok(ready, 'expected the built NestJS API to start')

  async function request(route, { token, body, status = 200 } = {}) {
    const response = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    assert.equal(response.status, status, route)
    return (await response.json()).data
  }

  await request('/polls', { status: 401 })
  await request('/profile', { token: randomBytes(32).toString('hex'), status: 401 })
  const [{ token: owner }, { token: guest }] = await Promise.all([request('/profile/guest', { body: {} }), request('/profile/guest', { body: {} })])
  assert.notEqual(owner, guest)
  const ownerProfile = await request('/profile', { token: owner })
  const guestProfile = await request('/profile', { token: guest })
  assert.notEqual(ownerProfile.id, guestProfile.id)
  assert.deepEqual(await request('/profile', { token: guest }), guestProfile)
  const guestRow = rows.poll_profiles.find(row => row.id === guestProfile.id)
  assert.equal(guestRow.guest_token_hash === createHash('sha256').update(guest).digest('hex'), true)
  assert.equal(JSON.stringify(rows).includes(guest), false)
  await request('/profile/wechat', { token: guest, status: 400, body: { code: '' } })
  await request('/profile/wechat', { token: guest, status: 503, body: { code: 'fixture-code' } })
  await request('/profile/wechat/merge', { token: guest, status: 403, body: { preference: 'guest' } })
  assert.deepEqual(await request('/profile', { token: guest }), guestProfile)

  const date = '2030-02-11'
  const poll = await request('/polls', { token: owner, body: { title: '虚构验收活动', note: '禁用后提交的说明', candidateDates: [date] } })
  const pollRow = rows.polls.find(row => row.id === poll.id)
  assert.equal(pollRow.note, '')
  pollRow.note = '历史活动说明'
  const detailPath = '/polls/' + poll.id
  const ownerDetail = await request(detailPath, { token: owner })
  assert.deepEqual(poll, ownerDetail)
  assert.equal(ownerDetail.submittedCount, 0)
  assert.equal(ownerDetail.note, '')
  const edited = await request(detailPath + '/edit', {
    token: owner,
    body: { title: '虚构验收活动', note: '禁用后编辑的说明', addedDates: [], expectedVersion: ownerDetail.editVersion },
  })
  assert.equal(edited.note, '')
  assert.equal(pollRow.note, '历史活动说明')
  await request(detailPath + '/answers', { token: owner, body: { answers: { [date]: 'free' }, expectedVersion: ownerDetail.answerVersion } })

  assert.deepEqual(await request('/polls', { token: guest }), [])
  await request('/profile/home', { status: 401 })
  assert.deepEqual(await request('/profile/home', { token: guest }), { profile: guestProfile, polls: [] })
  assert.equal(await request(detailPath, { token: guest }), null)
  assert.equal(await request(detailPath + '/summary', { token: guest }), null)
  await request(detailPath + '/answers', { token: guest, status: 403, body: { answers: { [date]: 'free' } } })
  assert.equal(await request('/polls/join', { token: guest, body: { code: '000000' } }), null)

  const [shareDetail, codeDetail] = await Promise.all([
    request('/polls/join-detail', { token: guest, body: { code: poll.code } }),
    request('/polls/join', { token: guest, body: { code: poll.code } }),
  ])
  assert.equal(shareDetail.id, poll.id)
  assert.deepEqual(codeDetail, shareDetail)
  assert.ok(shareDetail.members.some(member => member.isMe))
  const guestList = await request('/polls', { token: guest })
  assert.deepEqual(await request('/profile/home', { token: guest }), { profile: guestProfile, polls: guestList })
  assert.deepEqual(guestList.map(item => item.id), [poll.id])
  assert.equal(guestList[0].memberCount, 2)
  assert.equal(guestList[0].submittedCount, 1)
  assert.equal(guestList[0].previews[0].totalCount, 1)

  const joined = await request(detailPath, { token: guest })
  assert.equal(joined.members.find(member => member.isMe).submitted, false)
  assert.equal(joined.editVersion, undefined)
  for (const privateValue of [owner, guest, ownerProfile.id, guestProfile.id, guestRow.guest_token_hash]) {
    assert.equal(JSON.stringify(joined).includes(privateValue), false)
  }
  await request(detailPath + '/edit', { token: guest, status: 403, body: {} })

  const save = (answers, expectedVersion, status = 200) => request(detailPath + '/answers', {
    token: guest, status, body: { answers, notes: { [date]: '仅供验收的备注' }, expectedVersion },
  })
  const notesOnly = await save({}, joined.answerVersion)
  assert.equal(notesOnly.submittedCount, 1)
  const submitted = await save({ [date]: 'free' }, notesOnly.answerVersion)
  assert.equal(submitted.submittedCount, 2)
  assert.equal(submitted.previews[0].totalCount, 2)
  assert.equal(submitted.allFreeDays, 1)
  const submittedRow = rows.poll_members.find(row => row.member_id === guestProfile.id)
  assert.deepEqual(submittedRow.notes, {})
  submittedRow.notes = { [date]: '历史逐日备注' }
  await save({}, notesOnly.answerVersion, 409)
  const rejoined = await request('/polls/join-detail', { token: guest, body: { code: poll.code } })
  assert.equal(rejoined.submittedCount, 2)
  assert.deepEqual(rejoined.members.find(member => member.isMe).answers, { [date]: 'free' })
  assert.equal(rejoined.members.find(member => member.isMe).notes, undefined)
  const cleared = await request(detailPath + '/answers', {
    token: guest, body: { answers: {}, expectedVersion: submitted.answerVersion },
  })
  assert.equal(cleared.submittedCount, 1)
  assert.deepEqual(submittedRow.notes, { [date]: '历史逐日备注' })
  await request(detailPath + '/answers', {
    token: guest, body: { answers: {}, notes: {}, expectedVersion: cleared.answerVersion },
  })
  assert.deepEqual(submittedRow.notes, {})
  assert.ok(Number.isFinite(Date.parse(submittedRow.answer_saved_at)))
  const savedAt = submittedRow.answer_saved_at
  await request('/profile/rename', { token: guest, body: { nickname: '改名后的访客' } })
  assert.equal(rows.poll_members.find(row => row.member_id === guestProfile.id).answer_saved_at, savedAt)
  const [remaining] = await request('/polls', { token: guest })
  assert.equal(remaining.id, poll.id)
  assert.equal(remaining.submittedCount, 1)

  const wechatDeviceToken = randomBytes(32).toString('hex')
  rows.poll_wechat_sessions.push({ token_hash: createHash('sha256').update(wechatDeviceToken).digest('hex'), profile_id: ownerProfile.id })
  assert.deepEqual(await request('/profile', { token: wechatDeviceToken }), { ...ownerProfile, wechatLinked: true })
  await request('/profile/wechat/merge', { token: wechatDeviceToken, status: 400, body: { preference: 'invalid' } })
  assert.deepEqual((await request('/polls', { token: wechatDeviceToken })).map(item => item.id), [poll.id])
  const image = await sharp({ create: { width: 130, height: 160, channels: 3, background: 'blue' } }).png().toBuffer()
  await request('/profile/avatar', { token: guest, body: { image: image.toString('base64') }, status: 403 })
  await request('/profile/avatar', { token: wechatDeviceToken, body: { image: Buffer.from('not an image').toString('base64') }, status: 400 })
  const avatar = await request('/profile/avatar', { token: wechatDeviceToken, body: { image: image.toString('base64') } })
  assert.ok(avatar.avatarRevision)
  assert.equal((await request('/profile', { token: wechatDeviceToken })).avatarRevision, avatar.avatarRevision)
  const [card] = await request('/polls', { token: guest })
  const creator = card.creatorAvatar
  assert.equal(creator.revision, avatar.avatarRevision)
  const shared = await request(detailPath, { token: guest })
  assert.equal(shared.members.find(member => member.id === creator.memberId).avatarRevision, avatar.avatarRevision)
  const avatarUrl = base + detailPath + '/members/' + creator.memberId + '/avatar'
  const readAvatar = token => fetch(avatarUrl, { headers: { Authorization: 'Bearer ' + token } })
  const picture = await readAvatar(guest)
  assert.equal(picture.status, 200)
  assert.equal(picture.headers.get('content-type'), 'image/jpeg')
  const decoded = await sharp(Buffer.from(await picture.arrayBuffer())).metadata()
  assert.equal(decoded.width, 96)
  assert.equal(decoded.height, 96)
  const outsider = await request('/profile/guest', { body: {} })
  assert.equal((await readAvatar(outsider.token)).status, 404)
  assert.ok(!(await request('/polls/by-code/' + poll.code, { token: outsider.token })).creatorAvatar)
  const replacement = await request('/profile/avatar', { token: wechatDeviceToken, body: { image: image.toString('base64') } })
  assert.notEqual(replacement.avatarRevision, avatar.avatarRevision)
  await request('/profile/avatar', { token: wechatDeviceToken, body: { image: null } })
  assert.equal((await readAvatar(guest)).status, 404)
  await request('/profile/logout', { token: wechatDeviceToken, body: {} })
  await request('/profile', { token: wechatDeviceToken, status: 401 })
  assert.deepEqual((await request('/polls', { token: owner })).map(item => item.id), [poll.id])
  const draft = { title: '重试创建', candidateDates: [date], requestId: 'draft-retry-1' }
  const create = (token, body = draft) => request('/polls', { token, body })
  const [first, parallel] = await Promise.all([create(owner), create(owner)])
  const replay = await create(owner, { ...draft, candidateDates: [date, date] })
  assert.equal(first.id, parallel.id)
  assert.equal(first.code, replay.code)
  assert.equal(rows.poll_members.filter(m => m.poll_id === first.id).length, 1)
  assert.equal(rows.polls.filter(p => p.title === draft.title).length, 1)
  assert.equal('create_request_key' in first, false)
  await request('/polls', { token: owner, body: { ...draft, title: '修改内容' }, status: 409 })
  await request('/polls', { token: owner, body: { ...draft, requestId: '!' }, status: 400 })
  assert.notEqual((await create(guest)).id, first.id)
  assert.notEqual((await create(owner, { ...draft, requestId: 'draft-retry-2' })).id, first.id)
})
