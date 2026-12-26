const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, copyFileSync, writeFileSync, rmSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const path = require('node:path')

test('Windows Taro wrapper resolves the local CLI and preserves literal arguments and exit codes', { skip: process.platform !== 'win32' }, t => {
  const temp = realpathSync(tmpdir())
  const root = realpathSync(mkdtempSync(path.join(temp, 'taro wrapper ')))
  t.after(() => {
    if (path.dirname(root) === temp) rmSync(root, { recursive: true, force: true })
  })
  const scripts = path.join(root, '.cozeproj', 'scripts')
  const cli = path.join(root, 'node_modules', '@tarojs', 'cli', 'bin')
  mkdirSync(scripts, { recursive: true })
  mkdirSync(cli, { recursive: true })
  for (const file of ['local-workspace.cjs', 'taro-build.cjs']) {
    copyFileSync(path.join(__dirname, '..', '.cozeproj', 'scripts', file), path.join(scripts, file))
  }
  writeFileSync(path.join(cli, 'taro.js'), "console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) })); process.exitCode = 17")
  const args = ['--project', 'space & literal', 'double"quote']
  const result = spawnSync(process.execPath, [path.join(scripts, 'taro-build.cjs'), 'preview', 'tt', ...args], {
    env: { ...process.env, COZE_DRIVE_ROOT: path.join(root, 'not-on-drive') },
    encoding: 'utf8',
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 17, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { cwd: root, args: ['build', '--type', 'tt', '--preview', ...args] })
})
