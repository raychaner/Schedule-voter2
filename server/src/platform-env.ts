import { execSync } from 'child_process'

let loaded = false

/**
 * 平台项目环境变量不会自动进入进程 env，而官方 supabase-client 的加载器在
 * COZE_SUPABASE_URL 已存在时会直接返回，导致 WECHAT_APP_ID / WECHAT_APP_SECRET
 * 这类变量拿不到。这里始终从平台拉一次，只补齐缺失的键。
 */
export function loadPlatformEnv(): void {
  if (loaded) return

  const pythonCode = `
import sys
try:
    from coze_workload_identity import Client
    client = Client()
    for env_var in client.get_project_env_vars():
        print(f"{env_var.key}={env_var.value}")
    client.close()
except Exception as e:
    print(f"# Error: {e}", file=sys.stderr)
`

  try {
    const output = execSync(`python3 -c '${pythonCode.replace(/'/g, "'\"'\"'")}'`, {
      encoding: 'utf-8',
      timeout: 10000,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    for (const line of output.trim().split('\n')) {
      if (!line || line.startsWith('#')) continue
      const eqIndex = line.indexOf('=')
      if (eqIndex <= 0) continue
      const key = line.substring(0, eqIndex)
      let value = line.substring(eqIndex + 1)
      if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
        value = value.slice(1, -1)
      }
      // 只补齐「未定义」的键。空字符串是调用方显式设置的（例如测试用来模拟缺凭据），不能覆盖。
      if (process.env[key] === undefined) process.env[key] = value
    }
  } catch {
    // 平台变量不可用时保持进程原有的 env，业务侧会给出对应的降级提示。
  }

  loaded = true
}
