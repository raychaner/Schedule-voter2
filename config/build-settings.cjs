// Shared by every Taro build entry (pack, deploy, local CLI and watch).
/** @param {NodeJS.ProcessEnv} env */
function resolveBuildSettings(env) {
  const mode = env.TARO_APP_DATA_MODE ?? 'remote'
  if (mode !== 'remote' && mode !== 'local') {
    throw new Error('TARO_APP_DATA_MODE must be remote or local (explicit demo).')
  }
  const domain = (env.PROJECT_DOMAIN || env.COZE_PROJECT_DOMAIN_DEFAULT || '').trim()
  if (mode === 'remote' && (env.TARO_ENV === 'weapp' || env.TARO_ENV === 'tt')) {
    let parsed
    try { parsed = new URL(domain) } catch { /* Explain the missing configuration below. */ }
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('Remote mini-program build requires PROJECT_DOMAIN or COZE_PROJECT_DOMAIN_DEFAULT: an HTTPS backend origin (no path). For local demo only, explicitly set TARO_APP_DATA_MODE=local.')
    }
    return { mode, domain: parsed.origin }
  }
  return { mode, domain: domain.replace(/\/+$/, '') }
}
module.exports = { resolveBuildSettings }
