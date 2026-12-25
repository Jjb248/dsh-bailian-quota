// Built-in Bailian sign-in for dsh-bailian-quota.
//
// The plugin bundles the official CLI's runtime packages, so "Sign in" simply
// starts `auth login --oauth` as a child of the DSH host. The CLI opens the
// system browser, listens for the Aliyun OAuth callback, and writes the same
// ~/.bailian cache the quota reader already uses. The renderer only ever sees
// a small status object plus the public sign-in URL. Raw CLI output may contain
// callback codes, so it never crosses the host → renderer boundary.

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROUTE_LOGIN = '/plugins/dsh-bailian-quota/login'
export const CLI_ENTRY = fileURLToPath(new URL('./bailian-cli-entry.mjs', import.meta.url))

const LOGIN_ARGS = ['auth', 'login', '--oauth']
const DEFAULT_TIMEOUT_MS = 16 * 60_000
const MAX_CAPTURE = 16 * 1024
const ANSI_ESCAPES = /\u001b\[[0-?]*[ -/]*[@-~]/g
const URL_PATTERN = /https:\/\/[^\s"'<>]+/g

const MESSAGES = {
  'login-timeout': 'The Bailian sign-in did not finish in time.',
  'login-failed': 'The Bailian sign-in did not complete.',
  'cli-unavailable': 'The bundled Bailian CLI is unavailable.',
}

function append(current, chunk) {
  if (current.length >= MAX_CAPTURE) return current
  return (current + chunk.toString('utf8')).slice(0, MAX_CAPTURE)
}

/** Pull the public Aliyun sign-in URL out of the CLI's stdout, if present. */
export function extractLoginUrl(text) {
  const clean = String(text ?? '').replace(ANSI_ESCAPES, '')
  for (const match of clean.matchAll(URL_PATTERN)) {
    const raw = match[0].replace(/[)\],.;]+$/, '')
    try {
      const url = new URL(raw)
      if (url.protocol !== 'https:') continue
      const host = url.hostname.toLowerCase()
      if (host === 'aliyun.com' || host.endsWith('.aliyun.com') || host === 'alibabacloud.com' || host.endsWith('.alibabacloud.com')) {
        return url.toString()
      }
    } catch {
      // Not a URL; keep looking.
    }
  }
  return null
}

/**
 * One sign-in at a time. Status is one of idle | waiting | success | error.
 * `onSuccess` fires when the CLI exits cleanly (the quota cache is now valid).
 */
export function createLoginManager({
  spawnProcess = spawn,
  now = Date.now,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  entry = CLI_ENTRY,
  env,
  onSuccess,
} = {}) {
  const baseEnv = env ?? process.env
  let phase = 'idle'
  let loginUrl = null
  let startedAt = null
  let errorCode = null
  let message = null
  let current = null

  function snapshot() {
    return { status: phase, loginUrl, startedAt, errorCode, message }
  }

  function fail(attempt, code, text) {
    if (attempt.done) return
    attempt.done = true
    clearTimeout(attempt.timer)
    if (current === attempt) current = null
    phase = 'error'
    errorCode = code
    message = text
    loginUrl = null
    try { attempt.child.kill() } catch { /* already gone */ }
  }

  function start() {
    if (current) return snapshot()
    phase = 'waiting'
    loginUrl = null
    startedAt = now()
    errorCode = null
    message = null

    let node
    if (baseEnv.BAILIAN_NODE_PATH) node = { command: baseEnv.BAILIAN_NODE_PATH, env: { ...baseEnv } }
    else node = { command: process.execPath, env: { ...baseEnv, ELECTRON_RUN_AS_NODE: '1' } }

    let child
    try {
      child = spawnProcess(node.command, [entry, ...LOGIN_ARGS], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: node.env,
      })
    } catch (error) {
      const missing = error?.code === 'ENOENT'
      phase = 'error'
      errorCode = missing ? 'cli-unavailable' : 'login-failed'
      message = MESSAGES[errorCode]
      current = null
      return snapshot()
    }

    const attempt = { child, stdout: '', stderr: '', timer: null, done: false }
    current = attempt
    attempt.timer = setTimeout(() => {
      if (current !== attempt) return
      fail(attempt, 'login-timeout', MESSAGES['login-timeout'])
    }, timeoutMs)
    attempt.timer.unref?.()

    child.stdout?.on('data', (chunk) => {
      if (attempt.done || current !== attempt) return
      attempt.stdout = append(attempt.stdout, chunk)
      if (!loginUrl) {
        const found = extractLoginUrl(attempt.stdout)
        if (found) loginUrl = found
      }
    })
    child.stderr?.on('data', (chunk) => {
      if (attempt.done || current !== attempt) return
      attempt.stderr = append(attempt.stderr, chunk)
    })
    child.on('error', (error) => {
      if (current !== attempt || attempt.done) return
      const missing = error?.code === 'ENOENT'
      fail(attempt, missing ? 'cli-unavailable' : 'login-failed', MESSAGES[missing ? 'cli-unavailable' : 'login-failed'])
    })
    child.on('close', (code) => {
      if (current !== attempt || attempt.done) return
      attempt.done = true
      clearTimeout(attempt.timer)
      current = null
      if (code === 0) {
        phase = 'success'
        loginUrl = null
        errorCode = null
        message = null
        try {
          const result = onSuccess?.()
          if (result && typeof result.catch === 'function') result.catch(() => {})
        } catch {
          // A quota refresh failure must not turn a completed sign-in into an error.
        }
        return
      }
      const missing = /ERR_MODULE_NOT_FOUND|Cannot find (package|module)|MODULE_NOT_FOUND/.test(attempt.stderr)
      phase = 'error'
      errorCode = missing ? 'cli-unavailable' : 'login-failed'
      message = MESSAGES[errorCode]
      loginUrl = null
    })
    return snapshot()
  }

  function cancel() {
    const attempt = current
    current = null
    if (attempt) {
      attempt.done = true
      clearTimeout(attempt.timer)
      try { attempt.child.kill() } catch { /* already gone */ }
    }
    phase = 'idle'
    loginUrl = null
    startedAt = null
    errorCode = null
    message = null
    return snapshot()
  }

  async function handleRequest(req, res) {
    let status = 200
    let payload
    const headers = {}
    try {
      const pathname = new URL(req.url ?? '/', 'http://placeholder').pathname
      if (pathname !== ROUTE_LOGIN) {
        status = 404
        payload = { status: 'idle', errorCode: 'not-found', message: 'Unknown route', loginUrl: null, startedAt: null }
      } else if (req.method === 'GET') {
        payload = snapshot()
      } else if (req.method === 'POST') {
        payload = start()
      } else if (req.method === 'DELETE') {
        payload = cancel()
      } else {
        status = 405
        headers.allow = 'GET, POST, DELETE'
        payload = { status: 'idle', errorCode: 'method', message: 'Use GET, POST or DELETE for this route', loginUrl: null, startedAt: null }
      }
    } catch (error) {
      status = 500
      payload = { status: 'idle', errorCode: 'internal', message: error instanceof Error ? error.message : String(error), loginUrl: null, startedAt: null }
    }
    try {
      if (res.headersSent || res.writableEnded) return
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...headers,
      })
      res.end(JSON.stringify(payload))
    } catch {
      // The browser went away while we were answering.
    }
  }

  function dispose() {
    cancel()
  }

  return { start, cancel, status: snapshot, handleRequest, dispose }
}

export const _internals = { LOGIN_ARGS, DEFAULT_TIMEOUT_MS, MAX_CAPTURE }
