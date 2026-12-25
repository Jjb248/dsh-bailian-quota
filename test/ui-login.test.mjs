import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

function makeHarness(fetchImpl) {
  const intervals = new Map()
  let nextTimer = 1
  let definition = null
  const calls = []
  let respond = fetchImpl

  function mount(Component, props) {
    const hooks = []
    let cursor = 0
    let phase = 'idle'
    let dirty = false
    let closed = false
    const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
    function schedule() {
      if (closed) return
      if (phase !== 'idle') { dirty = true; return }
      if (dirty) return
      dirty = true
      queueMicrotask(() => { if (!closed) flush() })
    }
    const React = {
      Fragment: Symbol('Fragment'),
      createElement(type, elementProps, ...children) {
        const flat = []
        const push = (child) => {
          if (Array.isArray(child)) child.forEach(push)
          else if (child !== null && child !== undefined && child !== false && child !== true) flat.push(child)
        }
        children.forEach(push)
        return { type, props: elementProps || {}, children: flat }
      },
      useState(initial) {
        const index = cursor++
        if (!(index in hooks)) hooks[index] = { kind: 'state', state: typeof initial === 'function' ? initial() : initial }
        const hook = hooks[index]
        const setState = (value) => {
          if (closed) return
          const next = typeof value === 'function' ? value(hook.state) : value
          if (Object.is(next, hook.state)) return
          hook.state = next
          schedule()
        }
        return [hook.state, setState]
      },
      useRef(initial) {
        const index = cursor++
        if (!(index in hooks)) hooks[index] = { kind: 'ref', current: initial }
        return hooks[index]
      },
      useCallback(fn, deps) {
        const index = cursor++
        const hook = hooks[index]
        if (!hook || deps === undefined || !sameDeps(hook.deps, deps)) {
          hooks[index] = { kind: 'callback', fn, deps }
          return fn
        }
        return hook.fn
      },
      useEffect(fn, deps) {
        const index = cursor++
        const hook = hooks[index]
        if (!hook) {
          hooks[index] = { kind: 'effect', fn, deps, cleanup: null, queued: true }
          return
        }
        if (deps === undefined || !sameDeps(hook.deps, deps)) {
          hook.fn = fn
          hook.deps = deps
          hook.queued = true
        } else {
          hook.fn = fn
        }
      },
    }
    let tree = null
    function render() { active = React; phase = 'render'; cursor = 0; tree = Component(props) }
    function runEffects() {
      phase = 'effects'
      for (const hook of hooks) {
        if (!hook || hook.kind !== 'effect' || !hook.queued) continue
        hook.queued = false
        try { hook.cleanup?.() } catch { /* ignore */ }
        const cleanup = hook.fn()
        hook.cleanup = typeof cleanup === 'function' ? cleanup : null
      }
      phase = 'idle'
    }
    function flush() {
      while (!closed && dirty) { dirty = false; render(); runEffects() }
    }
    render()
    runEffects()
    if (dirty) queueMicrotask(() => flush())
    return {
      get tree() { return tree },
      unmount() {
        closed = true
        for (const hook of hooks) {
          if (hook?.kind === 'effect') {
            try { hook.cleanup?.() } catch { /* ignore */ }
            hook.cleanup = null
          }
        }
      },
    }
  }

  const sandbox = {
    window: { __ModuleLoader__: { load(def) { definition = def } } },
    navigator: { language: 'en-US' },
    fetch(url, options = {}) {
      const call = { url, method: options.method || 'GET' }
      calls.push(call)
      return respond(call)
    },
    setInterval(fn, ms) { const id = nextTimer++; intervals.set(id, { fn, ms }); return id },
    clearInterval(id) { intervals.delete(id) },
    setTimeout,
    clearTimeout,
    queueMicrotask,
    console,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(definition)
  const facade = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return active.createElement(type, props, ...children) },
    useState(initial) { return active.useState(initial) },
    useRef(initial) { return active.useRef(initial) },
    useCallback(fn, deps) { return active.useCallback(fn, deps) },
    useEffect(fn, deps) { return active.useEffect(fn, deps) },
  }
  let active = null
  const plugin = definition.factory((id) => { assert.equal(id, 'react'); return facade })
  let Component = null
  let dictionaries = null
  plugin.apply({
    effect: (fn) => fn(),
    locale: { register: (_ns, dicts) => { dictionaries = dicts; return () => {} } },
    slots: { inject: (_name, setup) => setup(), register: (options, component) => { assert.equal(options.name, 'shell.bottom'); Component = component; return () => {} } },
  })
  return {
    dictionaries,
    calls,
    intervals,
    mount() { return mount(Component, {}) },
    setRespond(fn) { respond = fn },
  }
}

function jsonResponse(payload, status = 200) {
  return Promise.resolve({ status, json: async () => payload, ok: status >= 200 && status < 300 })
}

async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function allNodes(node, out = []) {
  if (!node || typeof node !== 'object') return out
  out.push(node)
  for (const child of node.children || []) allNodes(child, out)
  return out
}

function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(text).join('')
}

function byClass(tree, className) {
  return allNodes(tree).filter((node) => typeof node.props?.className === 'string' && node.props.className.split(/\s+/).includes(className))
}

function byButton(tree, label) {
  return allNodes(tree).filter((node) => node.type === 'button' && text(node).trim() === label)
}

const NOT_LOGGED_IN = { ok: false, status: 'error', fetchedAt: 1000, error: { code: 'not-logged-in', message: 'No cached Bailian console login was found.' } }
const GOOD = {
  ok: true, status: 'ok', fetchedAt: 2000,
  usage: { used: 1234.5, total: 45000, remaining: 43765.5, percent: 2.7433, resetAt: 1800892800000 },
  plan: { specCode: 'essential', status: 'VALID', remainingDays: 30, startAt: 1798190673000, endAt: 1800892800000, autoRenew: false },
  addon: { remaining: 0, total: 0, activeCount: 0 },
  warnings: [],
}
const SIGN_IN_URL = 'https://signin.aliyun.com/oauth2/v1/auth?client_id=demo&state=xyz'

test('signed-out bar offers Sign in, dialog shows the waiting card with the public link, then success auto-refreshes', async () => {
  let state = NOT_LOGGED_IN
  let login = { status: 'idle', loginUrl: null, startedAt: null, errorCode: null, message: null }
  const harness = makeHarness((call) => {
    if (call.url === '/plugins/dsh-bailian-quota/state') return jsonResponse(state)
    if (call.url === '/plugins/dsh-bailian-quota/login' && call.method === 'GET') return jsonResponse(login)
    if (call.url === '/plugins/dsh-bailian-quota/login' && call.method === 'POST') {
      login = { status: 'waiting', loginUrl: SIGN_IN_URL, startedAt: 1500, errorCode: null, message: null }
      return jsonResponse(login)
    }
    if (call.url === '/plugins/dsh-bailian-quota/refresh') {
      state = GOOD
      return jsonResponse(state)
    }
    throw new Error(`unexpected fetch: ${call.method} ${call.url}`)
  })
  const view = harness.mount()
  await settle()

  const d = harness.dictionaries.en
  assert.equal(harness.calls.filter((c) => c.url.endsWith('/state')).length, 1)
  const signInBar = byClass(view.tree, 'bq-signin')
  assert.equal(signInBar.length, 1)
  assert.equal(text(signInBar[0]), d['login.cta'])
  assert.equal(signInBar[0].props.disabled, false)
  assert.equal(byClass(view.tree, 'bq-login-card').length, 0, 'no sign-in card before the user starts')
  assert.equal(byButton(view.tree, d['login.action']).length, 1, 'footer also offers sign-in')
  // The bar keeps the compact "unavailable" state instead of showing fake numbers.
  assert.equal(byClass(view.tree, 'bq-meter').length, 0, 'no quota meter without data')
  assert.equal(byClass(view.tree, 'bq-nums').length, 0, 'no quota numbers without data')

  // Clicking Sign in opens the dialog and starts the bundled OAuth flow.
  signInBar[0].props.onClick()
  await settle()
  assert.equal(harness.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/login')).length, 1)
  const waitingCard = byClass(view.tree, 'bq-login-card')
  assert.equal(waitingCard.length, 1)
  assert.equal(waitingCard[0].props['data-state'], 'waiting')
  assert.equal(waitingCard[0].props.role, 'status')
  assert.equal(text(waitingCard[0]).includes(d['login.waiting']), true)
  const link = byClass(view.tree, 'bq-login-link')
  assert.equal(link.length, 1)
  assert.equal(link[0].props.href, SIGN_IN_URL)
  assert.equal(link[0].props.target, '_blank')
  assert.equal(link[0].props.rel, 'noopener noreferrer')
  assert.equal(text(link[0]), d['login.openManual'])
  assert.equal(byClass(view.tree, 'bq-signin').length, 0, 'bar sign-in hides while waiting')
  assert.equal(byButton(view.tree, d['login.cancel']).length, 1)
  const pollTimers = [...harness.intervals.values()].filter((entry) => entry.ms === 1500)
  assert.equal(pollTimers.length, 1, 'waiting status starts the 1.5 s login poll')
  assert.equal(byButton(view.tree, d['dialog.refresh'])[0].props.disabled, true)

  // The OAuth callback completes: poll returns success, client starts a manual refresh.
  login = { status: 'success', loginUrl: null, startedAt: 1500, errorCode: null, message: null }
  await pollTimers[0].fn()
  await settle()
  assert.equal(harness.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/refresh')).length, 1)
  assert.equal(byClass(view.tree, 'bq-login-card').length, 0, 'success card disappears once the refresh finishes')
  assert.equal(byClass(view.tree, 'bq-alert').length, 0)
  assert.equal(byClass(view.tree, 'bq-signin').length, 0)
  assert.equal(byClass(view.tree, 'bq-pct').length, 1)
  assert.equal(text(byClass(view.tree, 'bq-pct')[0]), d['bar.used'].replace('{percent}', '2.74%'))
  assert.equal(text(byClass(view.tree, 'bq-nums')[0]), '1,234.5 / 45,000')
  assert.equal([...harness.intervals.values()].filter((entry) => entry.ms === 1500).length, 0, 'poll timer stops after success')
  assert.equal(harness.calls.filter((c) => c.url.endsWith('/state')).length, 1, 'automatic refresh uses POST /refresh, not /state')

  view.unmount()
  assert.equal([...harness.intervals.values()].length, 0, 'unmount clears every timer')
})

test('a failed sign-in shows the error card and Retry, and Cancel returns the bar to signed-out', async () => {
  let login = { status: 'idle', loginUrl: null, startedAt: null, errorCode: null, message: null }
  let attempts = 0
  const harness = makeHarness((call) => {
    if (call.url === '/plugins/dsh-bailian-quota/state') return jsonResponse(NOT_LOGGED_IN)
    if (call.url === '/plugins/dsh-bailian-quota/login' && call.method === 'GET') return jsonResponse(login)
    if (call.url === '/plugins/dsh-bailian-quota/login' && call.method === 'POST') {
      attempts += 1
      if (attempts === 1) {
        login = { status: 'error', loginUrl: null, startedAt: 1500, errorCode: 'login-timeout', message: 'secret child output must stay host-side' }
      } else {
        login = { status: 'waiting', loginUrl: SIGN_IN_URL, startedAt: 1600, errorCode: null, message: null }
      }
      return jsonResponse(login)
    }
    if (call.url === '/plugins/dsh-bailian-quota/login' && call.method === 'DELETE') {
      login = { status: 'idle', loginUrl: null, startedAt: null, errorCode: null, message: null }
      return jsonResponse(login)
    }
    throw new Error(`unexpected fetch: ${call.method} ${call.url}`)
  })
  const view = harness.mount()
  await settle()
  const d = harness.dictionaries.en

  // Start from the bar and simulate the first attempt timing out.
  byClass(view.tree, 'bq-signin')[0].props.onClick()
  await settle()
  const errorCard = byClass(view.tree, 'bq-login-card')
  assert.equal(errorCard.length, 1)
  assert.equal(errorCard[0].props['data-state'], 'error')
  assert.equal(errorCard[0].props.role, 'alert')
  assert.equal(text(errorCard[0]), d['login.timeout'])
  assert.equal(text(errorCard[0]).includes('secret child output'), false, 'host-only message must not be rendered')
  assert.equal(byClass(view.tree, 'bq-login-link').length, 0)
  assert.equal([...harness.intervals.values()].filter((entry) => entry.ms === 1500).length, 0, 'a failed attempt does not poll')
  const retry = byButton(view.tree, d['login.retry'])
  assert.equal(retry.length, 1)

  // Retry → waiting, then cancel through the footer.
  retry[0].props.onClick()
  await settle()
  assert.equal(byClass(view.tree, 'bq-login-card')[0].props['data-state'], 'waiting')
  assert.equal(byButton(view.tree, d['login.cancel']).length, 1)
  byButton(view.tree, d['login.cancel'])[0].props.onClick()
  await settle()
  assert.equal(harness.calls.filter((c) => c.method === 'DELETE' && c.url.endsWith('/login')).length, 1)
  assert.equal(byClass(view.tree, 'bq-login-card').length, 0)
  assert.equal(byClass(view.tree, 'bq-signin').length, 1, 'bar sign-in is available again after cancel')
  assert.equal([...harness.intervals.values()].filter((entry) => entry.ms === 1500).length, 0, 'cancel clears the login poll')
  // The next click starts a fresh login instead of getting stuck in the failed state.
  byClass(view.tree, 'bq-signin')[0].props.onClick()
  await settle()
  assert.equal(harness.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/login')).length, 3)
  assert.equal(byClass(view.tree, 'bq-login-card')[0].props['data-state'], 'waiting')
  view.unmount()
})

test('a signed-in user sees no sign-in affordance and opening the dialog only polls the cached login state', async () => {
  const harness = makeHarness((call) => {
    if (call.url === '/plugins/dsh-bailian-quota/state') return jsonResponse(GOOD)
    if (call.url === '/plugins/dsh-bailian-quota/login') return jsonResponse({ status: 'idle', loginUrl: null, startedAt: null, errorCode: null, message: null })
    throw new Error(`unexpected fetch: ${call.method} ${call.url}`)
  })
  const view = harness.mount()
  await settle()
  assert.equal(byClass(view.tree, 'bq-signin').length, 0)
  assert.equal(byClass(view.tree, 'bq-login-card').length, 0)
  assert.equal(byButton(view.tree, 'Sign in to Bailian').length, 0)
  // Open the dialog through the summary button (first button with class bq-summary).
  const summary = byClass(view.tree, 'bq-summary')[0]
  assert.ok(summary)
  summary.props.onClick()
  await settle()
  assert.equal(harness.calls.filter((c) => c.url.endsWith('/login') && c.method === 'GET').length, 1)
  assert.equal(harness.calls.filter((c) => c.url.endsWith('/login') && c.method !== 'GET').length, 0)
  assert.equal([...harness.intervals.values()].filter((entry) => entry.ms === 1500).length, 0)
  assert.equal(byClass(view.tree, 'bq-dialog').length, 1)
  view.unmount()
})
