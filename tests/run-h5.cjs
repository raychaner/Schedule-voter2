// Build a separate demo bundle so the static browser fixtures never use remote mode.
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const output = 'dist-h5-test'
const env = { ...process.env, TARO_APP_DATA_MODE: 'local', OUTPUT_ROOT: output, H5_BUILD_DIR: output }
for (const args of [['.cozeproj/scripts/taro-build.cjs', 'build', 'web'], ['--test', 'tests/h5-browser.cjs']]) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
