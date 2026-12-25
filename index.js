// Host half of dsh-bailian-quota.
//
// One in-memory quota snapshot per host process, shared by every window. The
// renderer never talks to Alibaba Cloud directly and never sees a credential:
// it only polls these two local JSON routes.

import { fetchQuota, QuotaError } from './bailian.js'
import { createLoginManager, ROUTE_LOGIN } from './login.js'

export const name = 'bailian-quota'

export const ROUTE_STATE = '/plugins/dsh-bailian-quota/state'
export const ROUTE_REFRESH = '/plugins/dsh-bailian-quota/refresh'
export { ROUTE_LOGIN }

const DEFAULT_TTL_MS = 25_000
const DEFAULT_ERROR_TTL_MS = 15_000
const DEFAULT_FORCE_MIN_MS = 0

/**
 * Host-side snapshot cache.
 *
 * - `state()` answers from cache while it is younger than `ttlMs`; once it is
 *   older (this is what the 30 s poll hits), it waits for a fresh fetch and
 *   returns that. A failed snapshot is retried after `errorTtlMs`.
 * - `manual()` always asks the upstream. Clicks that arrive while a request is
 *   in flight share it (`pending`); callers may opt into a debounce window with
 *   `forceMinMs` if they want to protect the upstream from repeated clicks.
 * - Concurrent callers share one in-flight request.
 */
export function createQuotaService({
  load = (options) => fetchQuota(options),
  fetchOptions = {},
  now = Date.now,
  ttlMs = DEFAULT_TTL_MS,
  errorTtlMs = DEFAULT_ERROR_TTL_MS,
  forceMinMs = DEFAULT_FORCE_MIN_MS,
} = {}) {
  let snapshot = null // last completed attempt (ok or error)
  let lastGood = null // last successful snapshot, kept for stale display
  let pending = null
  let lastAttempt = 0

  async function performFetch() {
    const startedAt = now()
    let next
    try {
      const data = await load({ ...fetchOptions })
      const usage = data?.usage
      if (
        !data || data.ok !== true || !usage
        || !Number.isFinite(usage.used) || !Number.isFinite(usage.total) || !Number.isFinite(usage.percent)
      ) {
        throw new QuotaError('parse', 'The quota reader returned an unexpected snapshot')
      }
      // Whitelist what crosses the host → renderer boundary. Even if the loader
      // grows extra fields (or is replaced in a test), the page can only ever
      // receive quota numbers and labels, never credentials or raw payloads.
      next = {
        ok: true,
        status: 'ok',
        fetchedAt: Number.isFinite(data.fetchedAt) ? data.fetchedAt : startedAt,
        usage: {
          used: usage.used,
          total: usage.total,
          remaining: Number.isFinite(usage.remaining) ? usage.remaining : Math.max(0, usage.total - usage.used),
          percent: usage.percent,
          resetAt: Number.isFinite(usage.resetAt) ? usage.resetAt : null,
        },
        plan: data.plan && typeof data.plan === 'object' ? {
          specCode: typeof data.plan.specCode === 'string' ? data.plan.specCode : null,
          status: typeof data.plan.status === 'string' ? data.plan.status : null,
          remainingDays: Number.isFinite(data.plan.remainingDays) ? data.plan.remainingDays : null,
          startAt: Number.isFinite(data.plan.startAt) ? data.plan.startAt : null,
          endAt: Number.isFinite(data.plan.endAt) ? data.plan.endAt : null,
          autoRenew: typeof data.plan.autoRenew === 'boolean' ? data.plan.autoRenew : null,
        } : null,
        addon: data.addon && typeof data.addon === 'object' ? {
          remaining: Number.isFinite(data.addon.remaining) ? data.addon.remaining : 0,
          total: Number.isFinite(data.addon.total) ? data.addon.total : 0,
          activeCount: Number.isFinite(data.addon.activeCount) ? data.addon.activeCount : 0,
        } : null,
        warnings: Array.isArray(data.warnings)
          ? data.warnings.slice(0, 5).map((warning) => ({
            code: typeof warning?.code === 'string' ? warning.code : 'unknown',
            message: typeof warning?.message === 'string' ? warning.message.slice(0, 200) : '',
          }))
          : [],
      }
      lastGood = next
    } catch (error) {
      const code = error instanceof QuotaError ? error.code : 'unknown'
      next = {
        ok: false,
        status: 'error',
        fetchedAt: startedAt,
        error: {
          code,
          message: typeof error?.message === 'string' && error.message ? error.message : 'Unexpected error while reading the quota',
        },
        ...(lastGood ? { last: lastGood } : {}),
      }
    }
    snapshot = next
    return snapshot
  }

  function refresh({ force = false } = {}) {
    if (pending) return pending
    const age = now() - lastAttempt
    if (snapshot) {
      const freshEnough = snapshot.ok ? age < ttlMs : age < errorTtlMs
      if (!force && freshEnough) return Promise.resolve(snapshot)
      if (force && snapshot.ok && age < forceMinMs) return Promise.resolve(snapshot)
    }
    lastAttempt = now()
    pending = performFetch().finally(() => { pending = null })
    return pending
  }

  function state() {
    if (!snapshot) return refresh()
    if (pending) return pending
    const age = now() - lastAttempt
    if (!snapshot.ok) return age >= errorTtlMs ? refresh() : Promise.resolve(snapshot)
    return age >= ttlMs ? refresh() : Promise.resolve(snapshot)
  }

  async function handleRequest(req, res) {
    let status = 200
    let payload = null
    const extraHeaders = {}
    try {
      const pathname = new URL(req.url ?? '/', 'http://placeholder').pathname
      if (pathname === ROUTE_STATE) {
        if (req.method !== 'GET') {
          status = 405
          extraHeaders.allow = 'GET'
          payload = { ok: false, status: 'error', error: { code: 'method', message: 'Use GET for this route' } }
        } else {
          payload = await state()
        }
      } else if (pathname === ROUTE_REFRESH) {
        if (req.method !== 'POST') {
          status = 405
          extraHeaders.allow = 'POST'
          payload = { ok: false, status: 'error', error: { code: 'method', message: 'Use POST for this route' } }
        } else {
          payload = await refresh({ force: true })
        }
      } else {
        status = 404
        payload = { ok: false, status: 'error', error: { code: 'not-found', message: 'Unknown route' } }
      }
    } catch (error) {
      status = 500
      payload = {
        ok: false,
        status: 'error',
        error: { code: 'internal', message: error instanceof Error ? error.message : String(error) },
      }
    }
    try {
      if (res.headersSent || res.writableEnded) return
      const body = JSON.stringify(payload)
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...extraHeaders,
      })
      res.end(body)
    } catch {
      // The browser went away while we were computing; nothing left to do.
    }
  }

  return {
    state,
    refresh,
    handleRequest,
    peek: () => snapshot,
  }
}

export function apply(ctx) {
  const service = createQuotaService()
  const login = createLoginManager({
    onSuccess: () => service.refresh({ force: true }),
  })
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => () => { login.dispose() }, 'bailian-quota: login cleanup')
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: ROUTE_STATE,
      handler: (req, res) => { void service.handleRequest(req, res) },
    }), 'bailian-quota: state route')
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: ROUTE_REFRESH,
      handler: (req, res) => { void service.handleRequest(req, res) },
    }), 'bailian-quota: refresh route')
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: ROUTE_LOGIN,
      handler: (req, res) => { void login.handleRequest(req, res) },
    }), 'bailian-quota: login route')
  })
}
