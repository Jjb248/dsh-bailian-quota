import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createQuotaService,
  ROUTE_REFRESH,
  ROUTE_STATE,
} from '../index.js'
import { QuotaError } from '../bailian.js'

function okSnapshot(n) {
  return {
    ok: true,
    fetchedAt: n,
    usage: { used: n, total: 100, remaining: 100 - n, percent: n, resetAt: 1800892800000 },
    plan: { specCode: 'essential', status: 'VALID', remainingDays: 30, startAt: 1, endAt: 2, autoRenew: false },
    addon: { remaining: 0, total: 0, activeCount: 0 },
    warnings: [],
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('state() fetches once, shares the in-flight request and serves the cache until the TTL expires', async () => {
  let clock = 10_000
  let calls = 0
  const gate = deferred()
  const service = createQuotaService({
    now: () => clock,
    ttlMs: 25_000,
    load: async () => { calls++; if (calls === 1) return gate.promise; return okSnapshot(calls * 10) },
  })

  const first = service.state()
  const second = service.state()
  assert.equal(first, second, 'concurrent callers must share one in-flight promise')
  gate.resolve(okSnapshot(5))
  const snapshot = await first
  assert.equal(snapshot.usage.used, 5)
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.fetchedAt, 5)
  assert.equal(calls, 1)

  clock += 24_000
  const cached = await service.state()
  assert.equal(cached.usage.used, 5)
  assert.equal(calls, 1)

  clock += 1_000 // age === ttl → refresh
  const fresh = await service.state()
  assert.equal(fresh.usage.used, 20)
  assert.equal(calls, 2)

  clock += 1_000
  const again = await service.state()
  assert.equal(again.usage.used, 20)
  assert.equal(calls, 2)
})

test('a successful manual refresh is debounced for forceMinMs and bypasses the normal TTL', async () => {
  let clock = 50_000
  let calls = 0
  const service = createQuotaService({
    now: () => clock,
    ttlMs: 25_000,
    forceMinMs: 5_000,
    load: async () => okSnapshot(++calls),
  })

  await service.state()
  assert.equal(calls, 1)
  clock += 3_000
  const debounced = await service.refresh({ force: true })
  assert.equal(debounced.usage.used, 1)
  assert.equal(calls, 1)
  clock += 2_000
  const forced = await service.refresh({ force: true })
  assert.equal(forced.usage.used, 2)
  assert.equal(calls, 2)
  // The forced result restarts the normal TTL window.
  clock += 1_000
  await service.state()
  assert.equal(calls, 2)
})

test('manual refresh asks upstream by default even when the cached result is brand new', async () => {
  let clock = 50_000
  let calls = 0
  const service = createQuotaService({
    now: () => clock,
    ttlMs: 25_000,
    load: async () => okSnapshot(++calls),
  })

  await service.state()
  assert.equal(calls, 1)
  clock += 3_000 // still inside the 25 s cache window that only applies to state()
  const forced = await service.refresh({ force: true })
  assert.equal(forced.usage.used, 2)
  assert.equal(calls, 2)
})

test('failed reads are cached briefly, retried after errorTtlMs and keep the last good snapshot', async () => {
  let clock = 1_000
  let calls = 0
  let fail = false
  const service = createQuotaService({
    now: () => clock,
    ttlMs: 25_000,
    errorTtlMs: 15_000,
    forceMinMs: 5_000,
    load: async () => {
      calls++
      if (fail) throw new QuotaError('network', 'offline')
      return okSnapshot(calls)
    },
  })

  const good = await service.state()
  assert.equal(good.ok, true)
  assert.equal(calls, 1)

  fail = true
  clock += 25_000
  const bad = await service.state()
  assert.equal(bad.ok, false)
  assert.equal(bad.status, 'error')
  assert.equal(bad.error.code, 'network')
  assert.equal(bad.error.message, 'offline')
  assert.equal(bad.last.usage.used, 1, 'the failed snapshot carries the last good one for stale display')
  assert.equal(calls, 2)

  clock += 14_999
  const stillBad = await service.state()
  assert.equal(stillBad.ok, false)
  assert.equal(stillBad.error.message, 'offline')
  assert.equal(calls, 2)

  clock += 1
  fail = false
  const recovered = await service.state()
  assert.equal(recovered.ok, true)
  assert.equal(recovered.usage.used, 3)
  assert.equal(calls, 3)
})

test('manual refresh is allowed while the service is in an error state', async () => {
  let clock = 0
  let calls = 0
  const service = createQuotaService({
    now: () => clock,
    load: async () => { calls++; throw new QuotaError('auth', 'sign in again') },
  })
  const first = await service.state()
  assert.equal(first.error.code, 'auth')
  assert.equal(calls, 1)
  clock += 50
  const second = await service.refresh({ force: true })
  assert.equal(second.ok, false)
  assert.equal(calls, 2)
})

test('unexpected loader results and plain errors are normalised to safe error snapshots', async () => {
  const wrongShape = createQuotaService({ load: async () => ({ ok: true }) })
  const a = await wrongShape.state()
  assert.equal(a.ok, false)
  assert.equal(a.error.code, 'parse')

  const plain = createQuotaService({ load: async () => { throw new Error('kaboom') } })
  const b = await plain.state()
  assert.equal(b.ok, false)
  assert.equal(b.error.code, 'unknown')
  assert.equal(b.error.message, 'kaboom')
})

function fakeRequest(method, url) {
  return { method, url }
}

function fakeResponse() {
  const response = {
    headersSent: false,
    writableEnded: false,
    status: undefined,
    headers: undefined,
    body: '',
    writeHead(status, headers) { response.status = status; response.headers = headers },
    end(chunk) { response.body = String(chunk ?? ''); response.writableEnded = true },
  }
  return response
}

test('HTTP handler serves both routes as JSON with no-store and never exposes loader secrets', async () => {
  let calls = 0
  const service = createQuotaService({ forceMinMs: 0, load: async () => { calls++; return { ...okSnapshot(12), secretToken: 'tok-must-not-leak' } } })

  const stateRes = fakeResponse()
  await service.handleRequest(fakeRequest('GET', `${ROUTE_STATE}?probe=1`), stateRes)
  assert.equal(stateRes.status, 200)
  assert.equal(stateRes.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(stateRes.headers['cache-control'], 'no-store')
  assert.equal(stateRes.headers['x-content-type-options'], 'nosniff')
  const payload = JSON.parse(stateRes.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.usage.used, 12)
  assert.equal(stateRes.body.includes('tok-must-not-leak'), false)
  assert.equal(calls, 1)

  const refreshRes = fakeResponse()
  await service.handleRequest(fakeRequest('POST', ROUTE_REFRESH), refreshRes)
  assert.equal(refreshRes.status, 200)
  assert.equal(JSON.parse(refreshRes.body).ok, true)
  assert.equal(calls, 2)
})

test('HTTP handler rejects wrong methods with 405 + Allow and unknown routes with 404', async () => {
  const service = createQuotaService({ load: async () => okSnapshot(1) })

  const wrongState = fakeResponse()
  await service.handleRequest(fakeRequest('POST', ROUTE_STATE), wrongState)
  assert.equal(wrongState.status, 405)
  assert.equal(wrongState.headers.allow, 'GET')
  assert.equal(JSON.parse(wrongState.body).error.code, 'method')

  const wrongRefresh = fakeResponse()
  await service.handleRequest(fakeRequest('GET', ROUTE_REFRESH), wrongRefresh)
  assert.equal(wrongRefresh.status, 405)
  assert.equal(wrongRefresh.headers.allow, 'POST')

  const missing = fakeResponse()
  await service.handleRequest(fakeRequest('GET', '/plugins/dsh-bailian-quota/nope'), missing)
  assert.equal(missing.status, 404)
  assert.equal(JSON.parse(missing.body).error.code, 'not-found')
})

test('HTTP handler reports an upstream failure as a JSON error snapshot while still answering 200', async () => {
  const service = createQuotaService({ load: async () => { throw new QuotaError('network', 'offline') } })
  const res = fakeResponse()
  await service.handleRequest(fakeRequest('GET', ROUTE_STATE), res)
  assert.equal(res.status, 200)
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, false)
  assert.equal(payload.status, 'error')
  assert.equal(payload.error.code, 'network')
})

test('HTTP handler does not write after the client already went away', async () => {
  const service = createQuotaService({ load: async () => okSnapshot(1) })
  const res = fakeResponse()
  res.headersSent = true
  await service.handleRequest(fakeRequest('GET', ROUTE_STATE), res)
  assert.equal(res.writableEnded, false)
  assert.equal(res.body, '')
})
