import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const clientPath = fileURLToPath(new URL('../client.js', import.meta.url))
const source = await readFile(clientPath, 'utf8')

function loadClient() {
  let definition = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) { definition = def },
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(definition, 'client.js must register itself with __ModuleLoader__')

  const seenRequires = []
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement: () => null,
    useCallback: (fn) => fn,
    useEffect: () => {},
    useRef: () => ({ current: null }),
    useState: (initial) => [initial, () => {}],
  }
  const plugin = definition.factory((id) => {
    seenRequires.push(id)
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  return { definition, plugin, seenRequires }
}

test('client.js registers a module through the DSH module loader and only requires react', () => {
  const { definition, plugin, seenRequires } = loadClient()
  assert.equal(definition.id, 'dsh-bailian-quota')
  assert.equal(typeof definition.factory, 'function')
  assert.deepEqual(seenRequires, ['react'])
  assert.deepEqual([...plugin.inject], ['slots', 'locale'])
  assert.equal(typeof plugin.apply, 'function')
})

test('apply registers the dictionaries and occupies the shell.bottom slot with the bound namespace', () => {
  const { plugin } = loadClient()
  const effects = []
  const localeRegistrations = []
  const slotInjections = []
  const slotRegistrations = []
  const ctx = {
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return dispose
    },
    locale: {
      register(ns, dicts) {
        localeRegistrations.push({ ns, dicts })
        return () => {}
      },
    },
    slots: {
      inject(name, setup) {
        slotInjections.push(name)
        return setup()
      },
      register(options, component) {
        slotRegistrations.push({ options, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  assert.equal(effects.length, 1)
  assert.equal(effects[0].label, 'bailian-quota: dictionaries')
  assert.equal(localeRegistrations.length, 1)
  const [{ ns, dicts }] = localeRegistrations
  assert.equal(ns, 'bailianQuota')
  assert.deepEqual(Object.keys(dicts).sort(), ['en', 'zh'])
  assert.deepEqual(slotInjections, ['shell.bottom'])
  assert.equal(slotRegistrations.length, 1)
  assert.equal(slotRegistrations[0].options.name, 'shell.bottom')
  assert.equal(slotRegistrations[0].options.locale, ns)
  assert.equal(typeof slotRegistrations[0].component, 'function')
})

function getDictionaries() {
  const { plugin } = loadClient()
  let dicts = null
  plugin.apply({
    effect: (fn) => fn(),
    locale: { register: (ns, d) => { dicts = d; return () => {} } },
    slots: { inject: (name, setup) => setup(), register: () => () => {} },
  })
  return dicts
}

test('English and Chinese dictionaries have identical keys and matching placeholders', () => {
  const { en, zh } = getDictionaries()
  const enKeys = Object.keys(en).sort()
  const zhKeys = Object.keys(zh).sort()
  assert.ok(enKeys.length > 30, `expected a substantial dictionary, got ${enKeys.length} keys`)
  assert.deepEqual(zhKeys, enKeys)
  for (const key of enKeys) {
    assert.equal(typeof en[key], 'string', `en.${key} must be a string`)
    assert.equal(typeof zh[key], 'string', `zh.${key} must be a string`)
    assert.ok(en[key].length > 0, `en.${key} must not be empty`)
    assert.ok(zh[key].length > 0, `zh.${key} must not be empty`)
    const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    assert.deepEqual(placeholders(zh[key]), placeholders(en[key]), `placeholders differ for ${key}`)
  }
})

test('every translation key used by client.js exists in both dictionaries', () => {
  const { en, zh } = getDictionaries()
  const used = new Set()
  for (const match of source.matchAll(/\bt\('([A-Za-z]+\.[A-Za-z.]+)'/g)) used.add(match[1])
  for (const match of source.matchAll(/['"]((?:plan\.status|help|common)\.[A-Za-z]+)['"]/g)) used.add(match[1])
  for (const status of ['active', 'expired', 'inactive']) used.add(`plan.status.${status}`)
  for (const key of ['help.login', 'help.cli', 'help.network', 'help.api', 'help.generic']) used.add(key)
  assert.ok(used.size > 20, `expected many keys, got ${used.size}`)
  for (const key of used) {
    assert.ok(Object.hasOwn(en, key), `missing en key: ${key}`)
    assert.ok(Object.hasOwn(zh, key), `missing zh key: ${key}`)
  }
})

test('client.js keeps credentials out of the renderer: only the plugin routes are fetched', () => {
  assert.equal(/bailian\.js|consoleTokens|session_ref|aliyun_oauth|authorization/i.test(source), false)
  const urls = [...source.matchAll(/const (STATE_URL|REFRESH_URL|LOGIN_URL) = '([^']+)'/g)].map((match) => [match[1], match[2]])
  assert.deepEqual(urls, [
    ['STATE_URL', '/plugins/dsh-bailian-quota/state'],
    ['REFRESH_URL', '/plugins/dsh-bailian-quota/refresh'],
    ['LOGIN_URL', '/plugins/dsh-bailian-quota/login'],
  ])
  assert.equal(/https?:\/\//.test(source.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'the renderer must not call external origins directly')
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
})

test('the sign-in card only links to HTTPS pages supplied by the host and never shows raw CLI errors', () => {
  assert.ok(source.includes("&& /^https:\\/\\//.test(login.loginUrl) ? login.loginUrl : null"), 'login links must require https')
  assert.match(source, /rel: 'noopener noreferrer'/)
  assert.equal(/login\.message|body\.message|attempt\.stderr/.test(source), false)
})

test('client.js parses as an ES script (no JSX or bare imports remain)', () => {
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'client.js' }))
  assert.equal(/^\s*import\s/m.test(source), false)
  assert.equal(/\bexport\s+(default|const|function)\b/.test(source), false)
})

test('the quota detail dialog uses a fully opaque theme surface, not the translucent menu token', () => {
  const rule = source.match(/\.bq-dialog\s*\{([^}]*)\}/)
  assert.ok(rule, 'missing .bq-dialog CSS rule')
  const declarations = rule[1].replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(declarations, /background-color:\s*var\(--dsw-alias-bg-layer-2,\s*#ffffff\)/)
  assert.equal(/--dsw-specific-menu/.test(declarations), false, 'the Windows menu token is only 64% opaque')
  assert.equal(/\b(?:opacity|background)\s*:/.test(declarations), false, 'no shorthand/opacity override should lower the dialog opacity')
})
