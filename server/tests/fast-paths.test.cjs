const test = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, createHash } = require('node:crypto')
const { PollsService } = require('../dist/polls/polls.service')

test('a valid session and each common operation use one RPC apiece', async () => {
  const service = new PollsService()
  const token = randomBytes(32).toString('hex')
  const profile = { id: 'owner', nickname: '发起人', wechatLinked: true, avatarRevision: 'r1' }
  const date = '2031-01-02'
  const poll = { id: 'poll', code: '123456', owner_id: profile.id, is_demo: false,
    title: '测试', candidate_dates: [date], date_tags: {}, edit_version: 1 }
  const member = { id: 'public-id', poll_id: poll.id, member_id: profile.id, answers: {}, answer_version: 0, avatar_revision: 'r1' }
  const rows = { poll, members: [member] }
  const calls = []
  let response
  service.serviceClient = { rpc: async (name, args) => {
    calls.push({ name, args })
    return { data: response, error: null }
  } }
  async function check(name, data, invoke) {
    calls.length = 0
    response = data
    const result = await invoke()
    assert.deepEqual(calls.map(c => c.name), [name])
    return result
  }
  const me = await check('resolve_poll_session', profile, () => service.findGuest(token))
  assert.deepEqual(calls[0].args, { p_token_hash: createHash('sha256').update(token).digest('hex') })
  assert.deepEqual(await check('get_poll_home', [], () => service.list(me)), [])
  const detail = await check('read_poll_detail', rows, () => service.getDetail(poll.id, me))
  assert.equal(detail.answerVersion, '0')
  assert.deepEqual(detail.creatorAvatar, { memberId: member.id, revision: 'r1' })
  assert.equal(detail.members[0].isMe, true)
  assert.equal(JSON.stringify(detail).includes('member_id'), false)
  assert.deepEqual(await check('join_poll_detail', rows, () => service.joinDetail(poll.code, me)), detail)
  const created = await check('create_poll_once', { poll, members: [{ ...member, avatar_revision: undefined }] },
    () => service.create({ title: poll.title, candidateDates: [date] }, me))
  assert.deepEqual(created, detail)
  const saved = await check('save_poll_answers', { poll, members: [{ ...member, answers: { [date]: 'free' }, answer_version: 1 }] },
    () => service.saveAnswers(poll.id, { [date]: 'free' }, undefined, '0', me))
  assert.equal(saved.allFreeDays, 1)
  assert.equal(saved.answerVersion, '1')
  assert.equal(calls[0].args.p_remove_notes, false)
  await check('save_poll_answers', rows, () => service.saveAnswers(poll.id, {}, {}, '1', me))
  assert.equal(calls[0].args.p_remove_notes, true)
  const avatar = await check('read_poll_avatar', { avatar_data: 'YQ==' },
    () => service.getMemberAvatar(poll.id, member.id, me.id))
  assert.equal(avatar.toString(), 'a')
  assert.deepEqual(calls[0].args, { p_profile_id: me.id, p_poll_id: poll.id, p_member_id: member.id })
  assert.equal(await check('read_poll_detail', null, () => service.getDetail(poll.id, me)), null)
})

test('RPC failures never replay writes, and save conflicts keep their HTTP status', async () => {
  const service = new PollsService()
  const identity = { id: 'user', nickname: '测试' }
  let calls = 0
  let reply
  service.serviceClient = {
    rpc: async () => { calls++; return reply },
    from: () => assert.fail('unexpected compatibility query'),
  }
  const save = () => service.saveAnswers('poll', {}, undefined, '0', identity)
  for (const [status, expected] of Object.entries({ conflict: 409, invalid: 400, forbidden: 403, missing: 404 })) {
    reply = { data: { status }, error: null }
    await assert.rejects(save, e => e.getStatus() === expected)
  }
  for (const code of ['42501', '57014', '']) {
    reply = { data: null, error: { code, message: 'sensitive diagnostic' } }
    await assert.rejects(save, { message: '数据库操作失败' })
    await assert.rejects(() => service.joinDetail('123456', identity), { message: '数据库操作失败' })
  }
  assert.equal(calls, 10)
})
