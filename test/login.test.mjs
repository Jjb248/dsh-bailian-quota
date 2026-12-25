import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { createLoginManager, extractLoginUrl, ROUTE_LOGIN, CLI_ENTRY, _internals } from '../login.js'

const entrySource = await readFile(fileURLToPath(new URL('../bailian-cli-entry.mjs', import.meta.url)), 'utf8')
const START_URL = 'https://signin.aliyun.com/oauth2/v1/auth?client_id=dsh-demo&state=abc123'

function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kills = 0
  child.kill = () => { child.kills++ }
  return child
}

function harness(options = {}) {
  const spawned = []
  const children = []
  const counts = { successes: 0 }
  let disposed = false
  const manager = createLoginManager({
    entry: 'C:\\plugin\\bailian-cli-entry.mjs',
    env: { PATH: 'C:\\Windows' },
    spawnProcess(command, args, spawnOptions) {
      if (options.spawnError) throw options.spawnError
      const child = fakeChild()
      spawned.push({ command, args, spawnOptions, child })
      children.push(child)
      return child
    },
    onSuccess: options.onSuccess ?? (() => { counts.successes++ }),
    timeoutMs: options.timeoutMs ?? 5_000,
  })
  return { manager, spawned, children, counts, get disposed() { return disposed } }
}

function tick(ms = 10) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

test('extractLoginUrl only accepts HTTPS Aliyun hosts and strips ANSI wrapping and trailing punctuation', () => {
  assert.equal(
    extractLoginUrl(`\u001b[36mOpening ${START_URL}\u001b[0m`),
    START_URL,
  )
  assert.equal(extractLoginUrl('(https://signin.aliyun.com/oauth2/auth?x=1).'), 'https://signin.aliyun.com/oauth2/auth?x=1')
  assert.equal(extractLoginUrl('https://signin.aliyun.com.evil.example/oauth'), null)
  assert.equal(extractLoginUrl('https://evil.example/?next=https://signin.aliyun.com/oauth'), null)
  assert.equal(extractLoginUrl('http://signin.aliyun.com/oauth'), null)
  assert.equal(extractLoginUrl('nothing here'), null)
  assert.equal(extractLoginUrl(null), null)
})

test('start spawns the bundled CLI with the host node in Electron run-as-node mode and returns waiting', () => {
  const { manager, spawned } = harness()
  assert.deepEqual(manager.status(), { status: 'idle', loginUrl: null, startedAt: null, errorCode: null, message: null })

  const first = manager.start()
  assert.equal(first.status, 'waiting')
  assert.equal(first.loginUrl, null)
  assert.equal(typeof first.startedAt, 'number')
  assert.equal(spawned.length, 1)
  const [{ command, args, spawnOptions }] = spawned
  assert.equal(command, process.execPath)
  assert.deepEqual(args, ['C:\\plugin\\bailian-cli-entry.mjs', 'auth', 'login', '--oauth'])
  assert.equal(spawnOptions.windowsHide, true)
  assert.deepEqual(spawnOptions.stdio, ['ignore', 'pipe', 'pipe'])
  assert.equal(spawnOptions.env.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(spawnOptions.env.PATH, 'C:\\Windows')

  // A second click while the first attempt is waiting must not spawn another CLI.
  assert.equal(manager.start().status, 'waiting')
  assert.equal(spawned.length, 1)
  manager.cancel()
})

test('BAILIAN_NODE_PATH overrides the runtime command without adding Electron flags', () => {
  const spawned = []
  const manager = createLoginManager({
    entry: '/plugin/entry.mjs',
    env: { PATH: '/usr/bin', BAILIAN_NODE_PATH: '/custom/node' },
    spawnProcess(command, args, options) {
      const child = fakeChild()
      spawned.push({ command, args, options, child })
      return child
    },
  })
  manager.start()
  assert.equal(spawned[0].command, '/custom/node')
  assert.deepEqual(spawned[0].args, ['/plugin/entry.mjs', 'auth', 'login', '--oauth'])
  assert.equal(Object.hasOwn(spawned[0].options.env, 'ELECTRON_RUN_AS_NODE'), false)
  manager.cancel()
})

test('stdout is scanned for the sign-in URL across chunks, ignores other hosts and never exposes raw output', async () => {
  const { manager, children } = harness()
  manager.start()
  const child = children[0]
  child.stdout.emit('data', Buffer.from('Some banner https://evil.example/login\r\n'))
  assert.equal(manager.status().loginUrl, null)
  assert.equal(manager.status().status, 'waiting')
  // An arbitrary HTTPS URL must not be promoted to a sign-in link.
  child.stdout.emit('data', Buffer.from('opening https://example.com/oauth'))
  assert.equal(manager.status().loginUrl, null)
  // The real link is found across two chunks. A secret debug line is also emitted.
  child.stdout.emit('data', Buffer.from('opening https://signin.ali'))
  child.stdout.emit('data', Buffer.from('yun.com/oauth2/v1/auth?client_id=dsh-demo&state=abc123\r\nDEBUG code=very-secret-code'))
  assert.equal(manager.status().loginUrl, START_URL)
  child.stderr.emit('data', Buffer.from('stderr debug token=another-secret'))

  const response = fakeResponse()
  await manager.handleRequest(fakeRequest('GET', `${ROUTE_LOGIN}?t=1`), response)
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  const body = JSON.parse(response.body)
  assert.equal(body.loginUrl, START_URL)
  assert.equal(response.body.includes('secret'), false)
  manager.cancel()
})

test('a clean exit marks success, fires onSuccess once and allows a later sign-in', () => {
  const { manager, children, counts } = harness()
  manager.start()
  children[0].stdout.emit('data', Buffer.from(START_URL))
  children[0].emit('close', 0)
  const done = manager.status()
  assert.equal(done.status, 'success')
  assert.equal(done.loginUrl, null)
  assert.equal(done.errorCode, null)
  assert.equal(done.message, null)
  assert.equal(counts.successes, 1)

  // A late duplicate close must not fire onSuccess again.
  children[0].emit('close', 0)
  assert.equal(counts.successes, 1)

  assert.equal(manager.start().status, 'waiting')
  assert.equal(children.length, 2)
  manager.cancel()
})

test('a throwing or rejecting onSuccess callback cannot turn a completed sign-in into an error', async () => {
  const throwing = harness({ onSuccess: () => { throw new Error('boom') } })
  throwing.manager.start()
  throwing.children[0].emit('close', 0)
  assert.equal(throwing.manager.status().status, 'success')

  const rejecting = harness({ onSuccess: () => Promise.reject(new Error('refresh failed')) })
  rejecting.manager.start()
  rejecting.children[0].emit('close', 0)
  assert.equal(rejecting.manager.status().status, 'success')
  await tick(5)
  assert.equal(rejecting.manager.status().status, 'success')
})

test('failed exits map missing runtime modules to cli-unavailable and other exits to login-failed', () => {
  const first = harness()
  first.manager.start()
  first.children[0].emit('close', 1)
  assert.equal(first.manager.status().status, 'error')
  assert.equal(first.manager.status().errorCode, 'login-failed')
  assert.equal(first.counts.successes, 0)

  assert.equal(first.manager.start().status, 'waiting')
  assert.equal(first.children.length, 2)
  first.children[1].stderr.emit('data', Buffer.from("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'bailian-cli-runtime'"))
  first.children[1].emit('close', 1)
  assert.equal(first.manager.status().errorCode, 'cli-unavailable')
  assert.equal(first.manager.status().loginUrl, null)
})

test('spawn errors and asynchronous error events are reported as cli-unavailable', () => {
  const missing = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
  const thrown = harness({ spawnError: missing })
  const state = thrown.manager.start()
  assert.equal(state.status, 'error')
  assert.equal(state.errorCode, 'cli-unavailable')
  assert.equal(thrown.spawned.length, 0)

  const async = harness()
  async.manager.start()
  async.children[0].emit('error', missing)
  assert.equal(async.manager.status().status, 'error')
  assert.equal(async.manager.status().errorCode, 'cli-unavailable')
  async.children[0].emit('close', 0)
  assert.equal(async.counts.successes, 0)

  const other = harness({ spawnError: new Error('spawn failed') })
  assert.equal(other.manager.start().errorCode, 'login-failed')
})

test('cancel and dispose stop a waiting CLI and ignore anything it emits afterwards', () => {
  const first = harness()
  first.manager.start()
  first.children[0].stdout.emit('data', Buffer.from(START_URL))
  const afterCancel = first.manager.cancel()
  assert.deepEqual(afterCancel, { status: 'idle', loginUrl: null, startedAt: null, errorCode: null, message: null })
  assert.equal(first.children[0].kills, 1)
  first.children[0].emit('close', 0)
  assert.equal(first.manager.status().status, 'idle')
  assert.equal(first.counts.successes, 0)
  // Cancel on idle is harmless.
  assert.equal(first.manager.cancel().status, 'idle')
  assert.equal(first.children[0].kills, 1)

  const second = harness()
  second.manager.start()
  second.manager.dispose()
  assert.equal(second.children[0].kills, 1)
  assert.equal(second.manager.status().status, 'idle')
})

test('a sign-in that is abandoned times out, kills the CLI and can be retried', async () => {
  const { manager, children, counts } = harness({ timeoutMs: 25 })
  manager.start()
  await tick(80)
  const state = manager.status()
  assert.equal(state.status, 'error')
  assert.equal(state.errorCode, 'login-timeout')
  assert.equal(children[0].kills, 1)
  children[0].emit('close', 0)
  assert.equal(counts.successes, 0)
  assert.equal(manager.status().errorCode, 'login-timeout')
  assert.equal(manager.start().status, 'waiting')
  manager.cancel()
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

test('HTTP handler exposes start (POST), poll (GET) and cancel (DELETE) only on its own route', async () => {
  const { manager, children, counts } = harness()
  const initial = fakeResponse()
  await manager.handleRequest(fakeRequest('GET', ROUTE_LOGIN), initial)
  assert.equal(initial.status, 200)
  assert.equal(JSON.parse(initial.body).status, 'idle')
  assert.equal(initial.headers['x-content-type-options'], 'nosniff')
  assert.equal(initial.headers['cache-control'], 'no-store')

  const start = fakeResponse()
  await manager.handleRequest(fakeRequest('POST', ROUTE_LOGIN), start)
  assert.equal(start.status, 200)
  assert.equal(JSON.parse(start.body).status, 'waiting')
  assert.equal(children.length, 1)

  children[0].stdout.emit('data', Buffer.from(START_URL))
  const poll = fakeResponse()
  await manager.handleRequest(fakeRequest('GET', ROUTE_LOGIN), poll)
  assert.equal(JSON.parse(poll.body).loginUrl, START_URL)

  const wrong = fakeResponse()
  await manager.handleRequest(fakeRequest('PUT', ROUTE_LOGIN), wrong)
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.allow, 'GET, POST, DELETE')

  const missing = fakeResponse()
  await manager.handleRequest(fakeRequest('GET', '/plugins/dsh-bailian-quota/other'), missing)
  assert.equal(missing.status, 404)
  assert.equal(JSON.parse(missing.body).errorCode, 'not-found')

  const cancel = fakeResponse()
  await manager.handleRequest(fakeRequest('DELETE', ROUTE_LOGIN), cancel)
  assert.equal(cancel.status, 200)
  assert.equal(JSON.parse(cancel.body).status, 'idle')
  assert.equal(children[0].kills, 1)
  children[0].emit('close', 0)
  assert.equal(counts.successes, 0)
})

test('login link stays on its own verified Aliyun origin when a callback URL is appended', () => {
  // The CLI prints a bare HTTPS sign-in URL; the link opens it in a new tab. If a callback
  // URL ever appeared in stdout, it must not be turned into a link, and raw output stays host-side.
  assert.equal(extractLoginUrl('Visit http://127.0.0.1:12345/oauth/callback?code=abc'), null)
  assert.equal(extractLoginUrl(`callback http://127.0.0.1:12345/oauth/callback?code=secret\n${START_URL}`), START_URL)
})

test('the bundled CLI wrapper only imports runnable runtime packages and exposes a narrow command surface', () => {
  assert.equal(_internals.LOGIN_ARGS.length, 3)
  assert.equal(CLI_ENTRY.endsWith('bailian-cli-entry.mjs'), true)
  assert.equal(entrySource.includes('bailian-cli-runtime'), true)
  assert.equal(entrySource.includes('bailian-cli-core'), true)
  assert.equal(entrySource.includes('bailian-cli-commands'), true)
  assert.equal(entrySource.includes('preControlPlane: () => resolvePreControlPlane(process.env)'), true)
  assert.equal(entrySource.includes('async () => resolvePreControlPlane'), false)
  for (const command of ["'auth login': authLogin", "'auth status': authStatus", "'auth logout': authLogout", "'usage token-plan': usageTokenPlan"]) {
    assert.equal(entrySource.includes(command), true, `missing command mapping: ${command}`)
  }
  assert.equal(/from ['"]bailian-cli['"]/.test(entrySource), false, 'the wrapper must import the runtime sub-packages, not the umbrella CLI package')
})
