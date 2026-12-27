import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  _internals,
  fetchQuota,
  normalizeSnapshot,
  QuotaError,
  readConsoleCredentials,
} from '../bailian.js'

const GATEWAY = 'https://bailian-cs.console.aliyun.com'
const TOKEN_KEY = JSON.stringify(['cn-beijing', 'domestic', null, GATEWAY])
const USED_FRACTION = 0.05366038871111111

const usageRaw = {
  per1MonthPercentage: USED_FRACTION,
  per1MonthUsedCredits: 2414.717492,
  per1MonthTotalCredits: 45000,
  per1MonthResetTime: 1800892800000,
  promoUsedCredits: 0,
  promoTotalCredits: 0,
}
const subscriptionRaw = {
  instanceCode: 'instance-secret-ish',
  specCode: 'essential',
  status: 'VALID',
  remainingDays: 30,
  startTime: 1798190673000,
  endTime: 1800892800000,
  autoRenewFlag: false,
}
const addonRaw = { remainingCredits: 0, totalCredits: 0, activeCount: 0 }

function envelope(api, inner) {
  return {
    code: '200',
    data: {
      DataV2: {
        ret: ['SUCCESS::ok'],
        data: inner,
        success: true,
        httpStatus: 200,
        errorCode: '',
        api,
        errorMsg: '',
      },
      httpStatusCode: 200,
      requestId: 'req-test',
      successResponse: true,
    },
  }
}

function okEnvelope(api, data) {
  return envelope(api, { msg: '', code: '200', data, requestId: 'req-test', success: true })
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }
}

async function makeHome(t, { token = 'tok-secret-123', configExtra = {}, oauth = {}, session = {} } = {}) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bq-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  await mkdir(path.join(home, '.bailian', 'oauth'), { recursive: true })
  await writeFile(path.join(home, '.bailian', 'config.json'), JSON.stringify({
    aliyun_oauth: { session_ref: 'session-abc', console_gateway: GATEWAY, ...oauth },
    ...configExtra,
  }))
  await writeFile(path.join(home, '.bailian', 'oauth', 'session-abc.json'), JSON.stringify({
    reference: 'session-abc',
    session: {
      accessToken: 'should-not-be-used',
      consoleTokens: token === null ? {} : { [TOKEN_KEY]: { token } },
      ...session,
    },
  }))
  return home
}

function mockConsoleFetch(overrides = {}) {
  const calls = []
  async function fetchImpl(url, init) {
    const api = new URL(url).searchParams.get('api')
    calls.push({ url, init, api })
    for (const [needle, handler] of Object.entries(overrides)) {
      if (api.includes(needle)) return typeof handler === 'function' ? handler(url, init) : handler
    }
    if (api === _internals.USAGE_API) return jsonResponse(okEnvelope(api, usageRaw))
    if (api === _internals.SUBSCRIPTION_API) return jsonResponse(okEnvelope(api, subscriptionRaw))
    if (api === _internals.ADDON_API) return jsonResponse(okEnvelope(api, addonRaw))
    throw new Error(`unexpected api ${api}`)
  }
  return { fetchImpl, calls }
}

test('normalizeSnapshot projects usage, plan and add-on into a token-free snapshot', () => {
  const snapshot = normalizeSnapshot({ usage: usageRaw, subscription: subscriptionRaw, addon: addonRaw, warnings: [] }, 1234)
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.fetchedAt, 1234)
  assert.equal(snapshot.usage.used, 2414.717492)
  assert.equal(snapshot.usage.total, 45000)
  assert.ok(Math.abs(snapshot.usage.percent - USED_FRACTION * 100) < 1e-9)
  assert.ok(Math.abs(snapshot.usage.remaining - (45000 - 2414.717492)) < 1e-6)
  assert.equal(snapshot.usage.resetAt, 1800892800000)
  assert.deepEqual(snapshot.plan, {
    specCode: 'essential', status: 'VALID', remainingDays: 30,
    startAt: 1798190673000, endAt: 1800892800000, autoRenew: false,
  })
  assert.deepEqual(snapshot.addon, { remaining: 0, total: 0, activeCount: 0 })
  assert.deepEqual(snapshot.warnings, [])
  assert.equal(JSON.stringify(snapshot).includes('instance-secret-ish'), false)
})

test('normalizeSnapshot accepts string numbers? no: rejects non-numeric quota fields', () => {
  assert.throws(() => normalizeSnapshot({ usage: {} }, 1), (error) => error instanceof QuotaError && error.code === 'parse')
  assert.throws(() => normalizeSnapshot({ usage: { per1MonthPercentage: '10' } }, 1), (error) => error.code === 'parse')
})

test('normalizeSnapshot derives the percentage from used/total when the reported fraction is absent', () => {
  const snapshot = normalizeSnapshot({ usage: { per1MonthUsedCredits: 80, per1MonthTotalCredits: 400 } }, 1)
  assert.equal(snapshot.usage.percent, 20)
  assert.equal(snapshot.plan, null)
  assert.equal(snapshot.addon, null)
})

test('normalizeSnapshot does not let a bad reported fraction hide used/total', () => {
  const snapshot = normalizeSnapshot({ usage: { per1MonthPercentage: 1.5, per1MonthUsedCredits: 45000, per1MonthTotalCredits: 45000 } }, 1)
  assert.equal(snapshot.usage.percent, 150)
  assert.equal(snapshot.usage.remaining, 0)
})

test('readConsoleCredentials picks the console token for the configured gateway', async (t) => {
  const home = await makeHome(t)
  const credentials = await readConsoleCredentials(home)
  assert.deepEqual(credentials, { token: 'tok-secret-123', gateway: GATEWAY, region: 'cn-beijing' })
})

test('readConsoleCredentials falls back to a token keyed by the same gateway host', async (t) => {
  const otherKey = JSON.stringify(['cn-shanghai', 'domestic', null, `${GATEWAY}/`])
  const home = await makeHome(t, { token: null, session: { consoleTokens: { [otherKey]: { token: 'fallback-tok' } } } })
  const credentials = await readConsoleCredentials(home)
  assert.equal(credentials.token, 'fallback-tok')
})

test('readConsoleCredentials reports missing login, missing token and bad gateway explicitly', async (t) => {
  const empty = await mkdtemp(path.join(os.tmpdir(), 'bq-empty-'))
  t.after(() => rm(empty, { recursive: true, force: true }))
  await assert.rejects(readConsoleCredentials(empty), (error) => error instanceof QuotaError && error.code === 'not-logged-in')

  const noToken = await makeHome(t, { token: null })
  await assert.rejects(readConsoleCredentials(noToken), (error) => error instanceof QuotaError && error.code === 'auth')

  const badGateway = await makeHome(t, { oauth: { console_gateway: 'ftp://example.test' } })
  await assert.rejects(readConsoleCredentials(badGateway), (error) => error instanceof QuotaError && error.code === 'not-logged-in')
})

test('readConsoleCredentials rejects a session_ref that tries to escape the oauth directory', async (t) => {
  const home = await makeHome(t, { oauth: { session_ref: '../config' } })
  await assert.rejects(readConsoleCredentials(home), (error) => error instanceof QuotaError && error.code === 'not-logged-in')
})

test('fetchQuota posts the console envelope with the cached bearer token and normalises the replies', async (t) => {
  const home = await makeHome(t)
  const { fetchImpl, calls } = mockConsoleFetch()
  const snapshot = await fetchQuota({ home, fetchImpl, now: () => 777, allowCliRefresh: false })
  assert.equal(snapshot.fetchedAt, 777)
  assert.equal(snapshot.usage.total, 45000)
  assert.equal(snapshot.plan.specCode, 'essential')
  assert.equal(calls.length, 3)
  for (const call of calls) {
    const url = new URL(call.url)
    assert.equal(url.origin + url.pathname, `${GATEWAY}/cli/api.json`)
    assert.equal(url.searchParams.get('action'), 'BroadScopeAspnGateway')
    assert.equal(url.searchParams.get('product'), 'sfm_bailian')
    assert.equal(call.init.method, 'POST')
    assert.equal(call.init.redirect, 'error')
    assert.equal(call.init.headers.authorization, 'Bearer tok-secret-123')
    assert.equal(call.init.headers['content-type'], 'application/x-www-form-urlencoded')
    const form = new URLSearchParams(call.init.body)
    assert.equal(form.get('region'), 'cn-beijing')
    const params = JSON.parse(form.get('params'))
    assert.equal(params.Api, call.api)
    assert.equal(params.V, '1.0')
    assert.deepEqual(params.Data.cornerstoneParam, {
      protocol: 'V2', console: 'ONE_CONSOLE', productCode: 'p_efm', switchUserType: 3, consoleSite: 'BAILIAN_ALIYUN',
    })
  }
  assert.ok(calls.some((call) => call.api === _internals.USAGE_API))
  assert.ok(calls.some((call) => call.api === _internals.SUBSCRIPTION_API))
  assert.ok(calls.some((call) => call.api === _internals.ADDON_API))
  assert.equal(JSON.stringify(snapshot).includes('tok-secret-123'), false)
})

test('fetchQuota keeps the quota when only the plan or add-on call fails', async (t) => {
  const home = await makeHome(t)
  const { fetchImpl } = mockConsoleFetch({
    subscription: () => jsonResponse({ code: '500', message: 'boom' }, 500),
    addon: () => jsonResponse({ nonsense: true }),
  })
  const snapshot = await fetchQuota({ home, fetchImpl, now: () => 5, allowCliRefresh: false })
  assert.equal(snapshot.usage.total, 45000)
  assert.equal(snapshot.plan, null)
  assert.equal(snapshot.addon, null)
  assert.equal(snapshot.warnings.length, 2)
  assert.ok(snapshot.warnings.every((warning) => typeof warning.message === 'string' && warning.message.length <= 200))
})

test('fetchQuota surfaces an expired console login as QuotaError(auth) and does not retry when CLI refresh is disabled', async (t) => {
  const home = await makeHome(t)
  const { fetchImpl, calls } = mockConsoleFetch({
    '/usage': () => jsonResponse({ code: 'NotLogined', successResponse: false }),
  })
  await assert.rejects(fetchQuota({ home, fetchImpl, allowCliRefresh: false }), (error) => error instanceof QuotaError && error.code === 'auth')
  // All three endpoints are asked in parallel; the failed usage call aborts the
  // attempt without spawning a second round when CLI refresh is disabled.
  assert.equal(calls.length, 3)
  assert.equal(calls.every((call) => call.api.includes('/tokenplan/personal/api/v2/')), true)
})

test('fetchQuota treats inner auth failures and HTTP 401 as auth errors', async (t) => {
  const home = await makeHome(t)
  const innerFail = mockConsoleFetch({
    '/usage': () => jsonResponse(envelope(_internals.USAGE_API, { success: false, code: 'TokenExpired', msg: 'token expired' })),
  })
  await assert.rejects(fetchQuota({ home, fetchImpl: innerFail.fetchImpl, allowCliRefresh: false }), (error) => error.code === 'auth')
  const http401 = mockConsoleFetch({ '/usage': () => jsonResponse({ message: 'nope' }, 401) })
  await assert.rejects(fetchQuota({ home, fetchImpl: http401.fetchImpl, allowCliRefresh: false }), (error) => error.code === 'auth')
})

test('fetchQuota treats a flattened gateway login error as auth instead of a parse failure', async (t) => {
  const home = await makeHome(t)
  const gatewayError = {
    code: '200',
    data: {
      success: false,
      httpStatus: 200,
      errorCode: 'BailianGateway.Login.NotLogined',
      api: _internals.USAGE_API,
      errorMsg: 'BailianGateway.Login.NotLogined',
    },
    httpStatusCode: '200',
    requestId: 'req-test',
    successResponse: true,
  }
  const { fetchImpl, calls } = mockConsoleFetch({
    '/usage': () => jsonResponse(gatewayError),
  })
  await assert.rejects(
    fetchQuota({ home, fetchImpl, allowCliRefresh: false }),
    (error) => error instanceof QuotaError && error.code === 'auth' && /login has expired/.test(error.message),
  )
  assert.equal(calls.length, 3)
})

test('fetchQuota reports a flattened non-auth gateway error with the gateway message', async (t) => {
  const home = await makeHome(t)
  const gatewayError = {
    code: '200',
    data: {
      success: false,
      httpStatus: 200,
      errorCode: 'BailianGateway.RateLimited',
      api: _internals.USAGE_API,
      errorMsg: 'BailianGateway.RateLimited',
    },
    successResponse: true,
  }
  const { fetchImpl } = mockConsoleFetch({
    '/usage': () => jsonResponse(gatewayError),
  })
  await assert.rejects(
    fetchQuota({ home, fetchImpl, allowCliRefresh: false }),
    (error) => error instanceof QuotaError && error.code === 'api' && error.message === 'BailianGateway.RateLimited',
  )
})

test('fetchQuota maps transport failures to network errors and non-JSON bodies to a safe error', async (t) => {
  const home = await makeHome(t)
  const offline = mockConsoleFetch({ '/usage': () => { throw new TypeError('fetch failed') } })
  await assert.rejects(fetchQuota({ home, fetchImpl: offline.fetchImpl, allowCliRefresh: false }), (error) => error instanceof QuotaError && error.code === 'network')
  const html = mockConsoleFetch({ '/usage': () => jsonResponse('<html>gateway</html>', 200) })
  await assert.rejects(fetchQuota({ home, fetchImpl: html.fetchImpl, allowCliRefresh: false }), (error) => error instanceof QuotaError && error.code === 'parse')
})
