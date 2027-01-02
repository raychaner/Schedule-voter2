const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createServer } = require('node:http')

function startPostgrestFixture() {
  const rows = { poll_profiles: [], polls: [], poll_members: [], poll_wechat_sessions: [] }
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const table = pathname.split('/').at(-1)
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(body === undefined ? undefined : JSON.stringify(body))
    }
    try {
      if (pathname === '/rest/v1/rpc/create_poll_once' && request.method === 'POST') {
        let text = ''
        for await (const chunk of request) text += chunk
        const { p_owner_id, p_request_key, p_code, p_title, p_dates } = JSON.parse(text)
        let poll = p_request_key && rows.polls.find(p => p.create_request_key === p_request_key)
        if (poll) {
          if (poll.owner_id !== p_owner_id || poll.title !== p_title || JSON.stringify(poll.candidate_dates) !== JSON.stringify(p_dates)) {
            return send(200, { status: 'conflict' })
          }
        } else {
          if (rows.polls.some(p => p.code === p_code)) return send(409, { code: '23505' })
          const profile = rows.poll_profiles.find(p => p.id === p_owner_id)
          const now = new Date().toISOString()
          poll = { id: randomUUID(), code: p_code, create_request_key: p_request_key, title: p_title, note: '',
            owner_id: profile.id, is_demo: false, candidate_dates: p_dates, date_tags: {}, edit_version: 1, created_at: now, updated_at: now }
          rows.polls.push(poll)
          rows.poll_members.push({ id: randomUUID(), poll_id: poll.id, member_id: profile.id, nickname: profile.nickname,
            answers: {}, notes: {}, answer_version: 0, created_at: now, updated_at: now })
        }
        return send(200, { status: 'created', poll, members: rows.poll_members.filter(m => m.poll_id === poll.id) })
      }
      // Simulate an existing deployment whose schema cache has no new RPCs yet.
      if (pathname.startsWith('/rest/v1/rpc/')) return send(404, { code: 'PGRST202' })
      assert.ok(pathname.startsWith('/rest/v1/') && rows[table])
      const filters = [...searchParams].filter(([, value]) => /^(eq\.|in\.)/.test(value))
      let result = rows[table].filter(row => filters.every(([key, filter]) => filter.startsWith('eq.')
        ? String(row[key]) === filter.slice(3)
        : filter.slice(4, -1).split(',').includes(String(row[key]))))

      if (request.method === 'POST' || request.method === 'PATCH') {
        let text = ''
        for await (const chunk of request) text += chunk
        const values = JSON.parse(text)
        if (request.method === 'PATCH') result.forEach(row => Object.assign(row, values))
        else {
          const conflict = searchParams.get('on_conflict')?.split(',')
          const duplicate = conflict && rows[table].some(row => conflict.every(key => row[key] === values[key]))
          if (duplicate) {
            assert.match(request.headers.prefer, /resolution=ignore-duplicates/)
            result = []
          } else {
            const now = new Date().toISOString()
            const defaults = table === 'poll_members' ? { answers: {}, notes: {}, answer_version: 0 } : {}
            const row = { id: randomUUID(), created_at: now, updated_at: now, ...defaults, ...values }
            rows[table].push(row)
            result = [row]
          }
        }
        if (!request.headers.prefer?.includes('return=representation')) return send(204)
      } else if (request.method === 'DELETE') {
        rows[table] = rows[table].filter(row => !result.includes(row))
        return send(204)
      } else assert.equal(request.method, 'GET')

      if (searchParams.has('offset') || searchParams.has('limit')) {
        const start = Number(searchParams.get('offset') ?? 0)
        result = result.slice(start, start + Number(searchParams.get('limit') ?? result.length))
      }
      const columns = searchParams.get('select')?.split(',')
      if (columns && !columns.includes('*')) result = result.map(row => Object.fromEntries(columns.map(key => [key, row[key]])))
      send(200, request.headers.accept?.includes('vnd.pgrst.object') ? result[0] ?? null : result)
    } catch (error) {
      send(500, { message: error.message })
    }
  })
  return { server, rows }
}

module.exports = { startPostgrestFixture }
