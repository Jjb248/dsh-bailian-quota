// Read the personal Bailian Token Plan quota.
//
// Everything here runs on the DSH host (never in the renderer):
//   1. reuse the console token that the official `bl` CLI cached under ~/.bailian,
//   2. ask the same three console APIs that the Token Plan page calls,
//   3. if that token has expired, run `bl usage token-plan --output json` once to
//      refresh it through the CLI's own OAuth flow, then retry.
//
// The token never leaves this module: snapshots only carry numbers and labels.

import { spawn } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_GATEWAY = 'https://bailian-cs.console.aliyun.com'
const BUNDLED_CLI_ENTRY = fileURLToPath(new URL('./bailian-cli-entry.mjs', import.meta.url))
const USAGE_API = 'zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage'
const SUBSCRIPTION_API = 'zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/subscription'
const ADDON_API = 'zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/addon/summary'
const REQUEST_TIMEOUT_MS = 15_000
const CLI_TIMEOUT_MS = 25_000
const MAX_CAPTURE_BYTES = 256 * 1024

export class QuotaError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'QuotaError'
    this.code = code
  }
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function looksLikeAuthFailure(value) {
  return /notlogined|not\s*logged|unauthori[sz]ed|invalid.{0,8}token|token.{0,8}(expired|invalid)|login.{0,8}(expired|required)|session.{0,8}expired/i.test(String(value ?? ''))
}

async function readJsonFile(file, label) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw new QuotaError('not-logged-in', `${label} was not found`)
    throw new QuotaError('io', `Cannot read ${label}: ${error?.message ?? error}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new QuotaError('not-logged-in', `${label} is not valid JSON; run the Bailian CLI login again`)
  }
}

/**
 * Resolve the cached console credential that `bl` wrote at login time.
 * The session file is located through `aliyun_oauth.session_ref` in config.json,
 * which is how the CLI itself finds the current login (sessions can rotate).
 */
export async function readConsoleCredentials(home = os.homedir()) {
  const root = path.join(home, '.bailian')
  const config = await readJsonFile(path.join(root, 'config.json'), 'Bailian CLI config')
  const oauth = config?.aliyun_oauth ?? {}
  const sessionRef = typeof oauth.session_ref === 'string' ? oauth.session_ref : ''
  if (!sessionRef || !/^[A-Za-z0-9._-]+$/.test(sessionRef)) {
    throw new QuotaError('not-logged-in', 'The Bailian CLI is not signed in on this machine')
  }
  const sessionFile = await readJsonFile(path.join(root, 'oauth', `${sessionRef}.json`), 'Bailian CLI session')
  const session = sessionFile?.session ?? {}
  const consoleTokens = session.consoleTokens && typeof session.consoleTokens === 'object' ? session.consoleTokens : {}

  const region = String(config.console_region || oauth.console_region || 'cn-beijing')
  const site = String(config.console_site || 'domestic')
  const gateway = String(oauth.console_gateway || DEFAULT_GATEWAY).trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(gateway)) {
    throw new QuotaError('not-logged-in', 'The Bailian CLI config has an unsupported console gateway')
  }

  const exactKey = JSON.stringify([region, site, null, gateway])
  let entry = consoleTokens[exactKey]
  if (!entry) {
    // Be forgiving about non-default keys: accept the first cached console token
    // that belongs to the same gateway host.
    let host = ''
    try { host = new URL(gateway).host } catch { host = '' }
    const key = host ? Object.keys(consoleTokens).find((candidate) => candidate.includes(host)) : undefined
    if (key) entry = consoleTokens[key]
  }
  const token = typeof entry?.token === 'string' ? entry.token : ''
  if (!token) throw new QuotaError('auth', 'The cached Bailian console session has no console token')
  return { token, gateway, region }
}

async function consoleRequest(credentials, api, fetchImpl) {
  // Same envelope as the Token Plan subscription page (ONE_CONSOLE / p_efm).
  const params = JSON.stringify({
    Api: api,
    V: '1.0',
    Data: {
      cornerstoneParam: {
        protocol: 'V2',
        console: 'ONE_CONSOLE',
        productCode: 'p_efm',
        switchUserType: 3,
        consoleSite: 'BAILIAN_ALIYUN',
      },
    },
  })
  const url = `${credentials.gateway}/cli/api.json?action=BroadScopeAspnGateway&product=sfm_bailian&api=${encodeURIComponent(api)}`

  let response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        accept: '*/*',
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Bearer ${credentials.token}`,
      },
      body: new URLSearchParams({ params, region: credentials.region }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'error',
    })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new QuotaError('network', `The Bailian console did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`)
    }
    throw new QuotaError('network', `Cannot reach the Bailian console: ${error?.message ?? error}`)
  }

  let payload = null
  try { payload = JSON.parse(await response.text()) } catch { payload = null }
  if (!payload || typeof payload !== 'object') {
    throw new QuotaError(response.ok ? 'parse' : 'network', `The Bailian console returned HTTP ${response.status} without a JSON body`)
  }

  const root = payload?.data && typeof payload.data === 'object' ? payload.data : null
  const outerCode = String(payload.code ?? '')
  // Successes wrap the payload in DataV2, but gateway errors such as
  // "BailianGateway.Login.NotLogined" arrive directly under `data`
  // (`data.success === false` + `data.errorCode`), without a DataV2 layer.
  const envelope = root?.DataV2 && typeof root.DataV2 === 'object' ? root.DataV2 : null
  const inner = envelope?.data && typeof envelope.data === 'object' ? envelope.data : null
  const innerCode = String(inner?.code ?? '')
  const directError = String(root?.errorMsg ?? root?.errorCode ?? '')

  if (
    looksLikeAuthFailure(outerCode)
    || looksLikeAuthFailure(innerCode)
    || looksLikeAuthFailure(envelope?.errorCode)
    || looksLikeAuthFailure(envelope?.errorMsg)
    || looksLikeAuthFailure(directError)
  ) {
    throw new QuotaError('auth', 'The Bailian console login has expired')
  }
  if (response.status === 401 || response.status === 403) {
    throw new QuotaError('auth', `The Bailian console refused the cached session (HTTP ${response.status})`)
  }
  if (!response.ok) {
    throw new QuotaError('api', `The Bailian console returned HTTP ${response.status}${outerCode ? ` (${outerCode})` : ''}`)
  }
  if (
    payload.successResponse === false
    || payload.success === false
    || root?.success === false
    || envelope?.success === false
    || inner?.success === false
  ) {
    const message = String(
      directError
      || envelope?.errorMsg
      || inner?.msg
      || envelope?.errorCode
      || inner?.code
      || outerCode
      || 'The Bailian console rejected the request',
    )
    if (looksLikeAuthFailure(message)) throw new QuotaError('auth', 'The Bailian console login has expired')
    throw new QuotaError('api', message.slice(0, 200))
  }
  if (!inner || inner.success !== true || !inner.data || typeof inner.data !== 'object') {
    throw new QuotaError('parse', 'The Bailian console returned an unexpected response shape')
  }
  return inner.data
}

async function pathExists(file) {
  try { await access(file); return true } catch { return false }
}

async function resolveCli(home) {
  const candidates = []
  if (process.env.BAILIAN_CLI_PATH) candidates.push(process.env.BAILIAN_CLI_PATH)
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
    candidates.push(path.join(appData, 'npm', 'bl.cmd'), path.join(appData, 'npm', 'bl.exe'))
  } else {
    candidates.push('/usr/local/bin/bl', '/opt/homebrew/bin/bl', path.join(home, '.local', 'bin', 'bl'), path.join(home, '.npm-global', 'bin', 'bl'))
  }
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return { command: candidate, shell: /\.(cmd|bat)$/i.test(candidate) }
  }
  return { command: 'bl', shell: process.platform === 'win32' }
}

function runCaptured(command, args, options = {}) {
  const { timeoutMs = CLI_TIMEOUT_MS, ...spawnOptions } = options
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...spawnOptions })
    } catch (error) {
      reject(new QuotaError('cli-unavailable', `Cannot start the Bailian CLI: ${error?.message ?? error}`))
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }
    const append = (current, chunk) => (current.length >= MAX_CAPTURE_BYTES ? current : (current + chunk.toString('utf8')).slice(0, MAX_CAPTURE_BYTES))
    child.stdout?.on('data', (chunk) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk) => { stderr = append(stderr, chunk) })
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish(reject, new QuotaError('cli-failed', `The Bailian CLI did not finish within ${timeoutMs / 1000} seconds`))
    }, timeoutMs)
    child.on('error', (error) => {
      const missing = error?.code === 'ENOENT'
      finish(reject, new QuotaError(missing ? 'cli-unavailable' : 'cli-failed', missing ? 'The Bundled Bailian CLI runtime was not found' : `Cannot run the Bailian CLI: ${error?.message ?? error}`))
    })
    child.on('close', (code) => finish(resolve, { code: code ?? 1, stdout, stderr }))
  })
}

/**
 * DSH desktop ships an Electron main executable that doubles as Node when
 * ELECTRON_RUN_AS_NODE is set (the runtime's own `bin/node` wrapper does the
 * same). A plain `node` executable ignores that variable, so one code path
 * covers both. BAILIAN_NODE_PATH is an escape hatch for tests and unusual hosts.
 */
function bundledCliCommand() {
  if (process.env.BAILIAN_NODE_PATH) {
    return { command: process.env.BAILIAN_NODE_PATH, env: { ...process.env } }
  }
  return { command: process.execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
}

async function runBundledCli(args, timeoutMs = CLI_TIMEOUT_MS) {
  const node = bundledCliCommand()
  return runCaptured(node.command, [BUNDLED_CLI_ENTRY, ...args], { env: node.env, timeoutMs })
}

/**
 * Run `usage token-plan --output json` through the plugin's bundled CLI once.
 * This refreshes the cached console token and proves the login works. No global
 * `bl` installation is needed; BAILIAN_CLI_PATH still overrides for development.
 */
export async function runCliRefresh(home = os.homedir()) {
  const args = ['usage', 'token-plan', '--output', 'json']
  let result
  if (process.env.BAILIAN_CLI_PATH) {
    const cli = await resolveCli(home)
    if (cli.shell) {
      // .cmd shims resolve through cmd.exe; wrap the whole line one extra time.
      const inner = `"${cli.command}" usage token-plan --output json`
      const line = `"${inner}"`
      result = await runCaptured(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', line], {
        env: process.env,
        windowsVerbatimArguments: true,
      })
    } else {
      result = await runCaptured(cli.command, args, { env: process.env })
    }
  } else {
    result = await runBundledCli(args)
  }
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 200)
    const missing = /not recognized as an internal or external command|command not found|ENOENT|ERR_MODULE_NOT_FOUND|Cannot find (package|module)|MODULE_NOT_FOUND/i.test(detail)
    if (missing) {
      throw new QuotaError('cli-unavailable', 'The bundled Bailian CLI components are missing or cannot start. Reinstall or update the plugin, then try again.')
    }
    if (looksLikeAuthFailure(detail) || /login|登录|登录状态|oauth|unauthori[sz]ed|未登录|过期/i.test(detail)) {
      throw new QuotaError('auth', 'The Bailian CLI login has expired')
    }
    throw new QuotaError('cli-failed', `The Bailian CLI refresh failed${detail ? `: ${detail}` : ` (exit code ${result.code})`}`)
  }
}

const LOGIN_HINT = 'Click Sign in to Bailian in the quota panel, then refresh again.'

/**
 * Fetch usage from the console, refreshing the CLI login once if the console
 * rejects the cached token. Returns a plain snapshot; throws QuotaError.
 */
export async function fetchQuota({ home = os.homedir(), fetchImpl = fetch, allowCliRefresh = true, now = Date.now } = {}) {
  let credentials = null
  let cliTried = false
  for (;;) {
    try {
      if (!credentials) credentials = await readConsoleCredentials(home)
      return await collectQuota(credentials, fetchImpl, now())
    } catch (error) {
      if (!(error instanceof QuotaError) || error.code !== 'auth' || cliTried || !allowCliRefresh) {
        throw error
      }
      cliTried = true
      try {
        await runCliRefresh(home)
      } catch (cliError) {
        if (cliError instanceof QuotaError && cliError.code === 'cli-failed') {
          throw new QuotaError('auth', `The Bailian console login has expired and the CLI could not refresh it. ${LOGIN_HINT}`)
        }
        if (cliError instanceof QuotaError && (cliError.code === 'auth' || cliError.code === 'cli-unavailable')) {
          throw new QuotaError(cliError.code, `${cliError.message}${cliError.code === 'auth' ? `. ${LOGIN_HINT}` : ''}`)
        }
        throw cliError
      }
      credentials = null
    }
  }
}

async function collectQuota(credentials, fetchImpl, fetchedAt) {
  const results = await Promise.allSettled([
    consoleRequest(credentials, USAGE_API, fetchImpl),
    consoleRequest(credentials, SUBSCRIPTION_API, fetchImpl),
    consoleRequest(credentials, ADDON_API, fetchImpl),
  ])
  const [usageResult, subscriptionResult, addonResult] = results
  if (usageResult.status === 'rejected') throw usageResult.reason

  const warnings = []
  for (const [label, result] of [['subscription', subscriptionResult], ['addon', addonResult]]) {
    if (result.status === 'rejected') {
      const error = result.reason
      warnings.push({ code: error instanceof QuotaError ? error.code : 'unknown', message: `${label}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200) })
    }
  }
  return normalizeSnapshot({
    usage: usageResult.value,
    subscription: subscriptionResult.status === 'fulfilled' ? subscriptionResult.value : null,
    addon: addonResult.status === 'fulfilled' ? addonResult.value : null,
    warnings,
  }, fetchedAt)
}

/**
 * Pure projection used by fetchQuota and by tests. Percent stays a fraction
 * here; the client turns it into text and clamps only the bar width.
 */
export function normalizeSnapshot(raw, fetchedAt) {
  const usage = raw?.usage ?? {}
  const used = finiteNumber(usage.per1MonthUsedCredits)
  const total = finiteNumber(usage.per1MonthTotalCredits)
  const reported = finiteNumber(usage.per1MonthPercentage)
  let percent = null
  if (reported !== null) percent = reported * 100
  else if (used !== null && total !== null && total > 0) percent = (used / total) * 100
  if (percent === null) throw new QuotaError('parse', 'The Bailian usage response has no quota numbers')
  if (used === null || total === null) throw new QuotaError('parse', 'The Bailian usage response is missing used/total credits')

  const subscription = raw?.subscription && typeof raw.subscription === 'object' ? raw.subscription : null
  const addon = raw?.addon && typeof raw.addon === 'object' ? raw.addon : null
  return {
    ok: true,
    fetchedAt,
    usage: {
      used,
      total,
      remaining: Math.max(0, total - used),
      percent: Math.max(0, percent),
      resetAt: finiteNumber(usage.per1MonthResetTime),
    },
    plan: subscription ? {
      specCode: typeof subscription.specCode === 'string' ? subscription.specCode : null,
      status: typeof subscription.status === 'string' ? subscription.status : null,
      remainingDays: finiteNumber(subscription.remainingDays),
      startAt: finiteNumber(subscription.startTime),
      endAt: finiteNumber(subscription.endTime),
      autoRenew: typeof subscription.autoRenewFlag === 'boolean' ? subscription.autoRenewFlag : null,
    } : null,
    addon: addon ? {
      remaining: finiteNumber(addon.remainingCredits) ?? 0,
      total: finiteNumber(addon.totalCredits) ?? 0,
      activeCount: finiteNumber(addon.activeCount) ?? 0,
    } : null,
    warnings: Array.isArray(raw?.warnings) ? raw.warnings : [],
  }
}

export const _internals = { USAGE_API, SUBSCRIPTION_API, ADDON_API, REQUEST_TIMEOUT_MS }
