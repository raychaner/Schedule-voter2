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
