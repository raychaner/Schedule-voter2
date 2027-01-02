import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parse as parseDotenv } from 'dotenv'
import { logServerTiming } from './request-metrics'

export const DATABASE_ENV_KEYS = [
  'COZE_SUPABASE_URL',
  'COZE_SUPABASE_ANON_KEY',
  'COZE_SUPABASE_SERVICE_ROLE_KEY',
] as const

export const WECHAT_ENV_KEYS = ['WECHAT_APP_ID', 'WECHAT_APP_SECRET'] as const

const PLATFORM_ENV_KEYS = [...DATABASE_ENV_KEYS, ...WECHAT_ENV_KEYS]
type PlatformEnvKey = typeof PLATFORM_ENV_KEYS[number]

const LOAD_TIMEOUT_MS = 8_000
const RETRY_DELAY_MS = 5_000
const PYTHON_CODE = `
import json
import sys
from contextlib import redirect_stdout

with redirect_stdout(sys.stderr):
    from coze_workload_identity import Client
    client = Client()
    try:
        keys = set(sys.argv[1:])
        values = {item.key: item.value for item in client.get_project_env_vars() if item.key in keys}
    finally:
        client.close()

print(json.dumps(values))
`

let dotenvLoaded = false
let pendingLoad: Promise<void> | undefined
let retryAfter = 0

export function hasPlatformEnv(keys: readonly PlatformEnvKey[]): boolean {
  return keys.every(key => Boolean(process.env[key]))
}

function loadLocalEnv(): void {
  try {
    const variables = parseDotenv(readFileSync('.env'))
    for (const key of PLATFORM_ENV_KEYS) {
      if (process.env[key] === undefined && variables[key] !== undefined) process.env[key] = variables[key]
    }
  } catch {
    // Local dotenv is optional; the platform loader can supply missing values.
  }
}

function fetchPlatformEnv(): Promise<void> {
  const startedAt = performance.now()
  return new Promise(resolve => {
    execFile('python3', ['-c', PYTHON_CODE, ...PLATFORM_ENV_KEYS], {
      encoding: 'utf8',
      timeout: LOAD_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: 256 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      let outcome = 'loaded'
      if (error) {
        outcome = error.killed ? 'timeout' : 'failed'
      } else {
        try {
          const values: unknown = JSON.parse(stdout)
          if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error()
          const variables = values as Record<string, unknown>
          for (const key of PLATFORM_ENV_KEYS) {
            const value = variables[key]
            if (process.env[key] === undefined && typeof value === 'string' && value) {
              process.env[key] = value
            }
          }
        } catch {
          outcome = 'failed'
        }
      }
      logServerTiming('platform_env_load', {
        durationMs: Math.round(performance.now() - startedAt),
        outcome,
        databaseReady: hasPlatformEnv(DATABASE_ENV_KEYS),
        wechatReady: hasPlatformEnv(WECHAT_ENV_KEYS),
      })
      resolve()
    })
  })
}

export async function loadPlatformEnv(keys: readonly PlatformEnvKey[] = PLATFORM_ENV_KEYS): Promise<void> {
  if (!keys.some(key => process.env[key] === undefined)) return

  if (!dotenvLoaded) {
    loadLocalEnv()
    dotenvLoaded = true
  }
  if (!keys.some(key => process.env[key] === undefined)) return
  if (pendingLoad) return pendingLoad
  if (performance.now() < retryAfter) return

  pendingLoad = fetchPlatformEnv().finally(() => {
    retryAfter = performance.now() + RETRY_DELAY_MS
    pendingLoad = undefined
  })
  return pendingLoad
}
