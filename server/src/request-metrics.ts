import { AsyncLocalStorage } from 'node:async_hooks'
import type { RequestHandler } from 'express'

interface RequestMetrics {
  firstBusinessRequest?: boolean
  authMs: number
  dbCalls: number
  dbMs: number
}

const SLOW_REQUEST_MS = 500
const activeRequest = new AsyncLocalStorage<RequestMetrics>()
let sawBusinessRequest = false

export function logServerTiming(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, ...fields }))
}

export const requestMetricsMiddleware: RequestHandler = (request, response, next) => {
  const startedAt = performance.now()
  const metrics: RequestMetrics = { authMs: 0, dbCalls: 0, dbMs: 0 }
  response.once('close', () => {
    if (metrics.firstBusinessRequest === undefined) return
    const durationMs = Math.round(performance.now() - startedAt)
    if (!metrics.firstBusinessRequest && durationMs < SLOW_REQUEST_MS) return
    logServerTiming('business_request', {
      first: metrics.firstBusinessRequest,
      method: request.method,
      route: request.route?.path,
      statusCode: response.writableFinished ? response.statusCode : null,
      durationMs,
      authMs: Math.round(metrics.authMs),
      dbCalls: metrics.dbCalls,
      dbMs: Math.round(metrics.dbMs),
    })
  })
  activeRequest.run(metrics, next)
}

export function markBusinessRequest(): void {
  const metrics = activeRequest.getStore()
  if (!metrics) return
  metrics.firstBusinessRequest = !sawBusinessRequest
  sawBusinessRequest = true
}

export async function measureDbCall<T>(query: PromiseLike<T>): Promise<T> {
  const metrics = activeRequest.getStore()
  if (!metrics) return query
  metrics.dbCalls += 1
  const startedAt = performance.now()
  try {
    return await query
  } finally {
    metrics.dbMs += performance.now() - startedAt
  }
}

export function recordAuthMs(ms: number): void {
  const metrics = activeRequest.getStore()
  if (metrics) metrics.authMs += ms
}
