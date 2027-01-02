const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const path = require('node:path')

const bash = process.platform === 'win32' ? process.env.GIT_BASH : 'bash'
test('backend image validates and builds only the server without a mini-program origin', { skip: !bash }, t => {
  const temp = realpathSync(tmpdir())
  const root = realpathSync(mkdtempSync(path.join(temp, 'image build ')))
  t.after(() => {
    if (path.dirname(root) === temp) rmSync(root, { recursive: true, force: true })
  })
  const scripts = path.join(root, '.cozeproj', 'scripts')
  mkdirSync(scripts, { recursive: true })
  for (const file of ['deploy_build.sh', 'init_env.sh']) {
    const source = readFileSync(path.join(__dirname, '..', '.cozeproj', 'scripts', file), 'utf8')
    writeFileSync(path.join(scripts, file), source.replace(/\r\n/g, '\n'))
  }
  const result = spawnSync(bash, ['-c', `
    unset PROJECT_DOMAIN COZE_PROJECT_DOMAIN_DEFAULT TARO_APP_DATA_MODE
    export COZE_TARO_LOCAL_ACTIVE="$PWD" COZE_WORKSPACE_PATH="$PWD" COZE_TARO_LOCAL_MIRROR=1
    pnpm() {
      echo "$*" >> commands
      case "$*" in
        validate) return 0 ;;
        build:server) mkdir -p server/dist && echo built > server/dist/main.js ;;
        *) return 1 ;;
      esac
    }
    source "$0"
  `, '.cozeproj/scripts/deploy_build.sh'], { cwd: root, encoding: 'utf8' })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readFileSync(path.join(root, 'commands'), 'utf8').trim().split(/\r?\n/), ['validate', 'build:server'])
})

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

const { resolveBuildSettings } = require('../config/build-settings.cjs')
test('all builds default to remote; demo must be selected explicitly', () => {
  assert.deepEqual(resolveBuildSettings({ TARO_ENV: 'weapp', PROJECT_DOMAIN: 'https://example.invalid/' }), { mode: 'remote', domain: 'https://example.invalid' })
  assert.deepEqual(resolveBuildSettings({ TARO_ENV: 'tt', COZE_PROJECT_DOMAIN_DEFAULT: 'https://example.invalid' }), { mode: 'remote', domain: 'https://example.invalid' })
  assert.deepEqual(resolveBuildSettings({ TARO_ENV: 'h5' }), { mode: 'remote', domain: '' })
  assert.deepEqual(resolveBuildSettings({ TARO_ENV: 'weapp', TARO_APP_DATA_MODE: 'local' }), { mode: 'local', domain: '' })
  for (const invalid of ['', 'demo', 'REMOTE']) assert.throws(() => resolveBuildSettings({ TARO_APP_DATA_MODE: invalid }), /TARO_APP_DATA_MODE/)
})
test('remote mini-program build fails closed when backend origin is missing or invalid', () => {
  for (const domain of ['', 'http://example.invalid', 'https://example.invalid/api', 'https://example.invalid/?x=1', 'https://name:pass@example.invalid']) {
    assert.throws(() => resolveBuildSettings({ TARO_ENV: 'weapp', PROJECT_DOMAIN: domain }), /HTTPS backend origin/)
  }
  assert.throws(() => resolveBuildSettings({ TARO_ENV: 'tt' }), /HTTPS backend origin/)
})
