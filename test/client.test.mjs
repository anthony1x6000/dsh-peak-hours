import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'

const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  Fragment: 'fragment',
}

function fakeRequire(id) {
  if (id === 'react') return react
  throw new Error(`unexpected require ${id}`)
}

let loaded
let client

before(async () => {
  globalThis.window = {
    __ModuleLoader__: { load: (entry) => { loaded = entry } },
  }
  await import('../client/client.js')
  client = loaded.factory(fakeRequire)
})

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

function makeCatalog(groups) {
  return {
    models: {
      async catalog() {
        return { ok: true, value: { groups } }
      },
    },
  }
}

describe('client module', () => {
  it('loads under the package name and injects slots, locale, and the remote catalog', () => {
    assert.equal(loaded.id, 'dsh-peak-hours')
    assert.deepEqual(client.inject, ['slots', 'locale', 'remote', 'remote.models'])
    assert.equal(client.NS, 'peak-hours')
    assert.equal(client.KEY, 'dsh-peak-hours#peak-hours')
  })

  it('registers dictionaries, the Plugins row page, and the sidebar footer button', () => {
    const registered = []
    const dictionaries = []
    const events = []
    let offEvents
    const cleanup = []
    const ctx = {
      effect: (factory, label) => {
        const result = factory()
        if (typeof result === 'function') cleanup.push(result)
        return result
      },
      locale: {
        register: (ns) => { dictionaries.push(ns); return () => {} },
        bind: () => (key) => `bound:${key}`,
      },
      remote: {
        $on: (name, callback) => {
          events.push(name)
          offEvents = () => events.push('off')
          return offEvents
        },
        models: makeCatalog([]),
      },
      slots: {
        inject: (slot, register) => register(),
        register: (options, component) => {
          registered.push({ slot: options.name, options, component })
          return () => {}
        },
      },
    }
    client.apply(ctx)
    assert.deepEqual(dictionaries, ['peak-hours'])
    assert.deepEqual(events, ['settings/document-updated'])
    assert.equal(registered.length, 2)

    const row = registered.find((entry) => entry.slot === 'plugins.row.config')
    assert.equal(row.options.key, 'dsh-peak-hours#peak-hours')
    assert.equal(row.options.locale, 'peak-hours')
    assert.equal(typeof row.component, 'function')
    const page = row.component({ view: 'summary', t: (key) => key })
    assert.equal(page.type, client.RulesPage)

    const footer = registered.find((entry) => entry.slot === 'sidebar.footer.action')
    assert.equal(footer.options.id, 'peak-hours-toggle')
    assert.equal(footer.options.order, 5)
    assert.equal(footer.options.locale, 'peak-hours')
    assert.equal(footer.options.label(), 'bound:buttonLabel')
    const button = footer.component({ t: (key) => key, wide: true })
    assert.equal(button.type, client.PeakHoursButton)
    assert.equal(typeof button.props.store.snapshot, 'function')
    assert.equal(typeof button.props.store.toggle, 'function')

    cleanup.forEach((fn) => fn())
    assert.deepEqual(events, ['settings/document-updated', 'off'])
  })
})

describe('draft helpers', () => {
  it('turns saved rules into editable text rows', () => {
    assert.deepEqual(
      client.draftFrom({
        rules: [
          {
            provider: 'deepseek',
            model: 'deepseek-v4.1-flash',
            peakStart: '09:00',
            peakEnd: '17:00',
            offPeakStart: '17:00',
            offPeakEnd: '09:00',
          },
          { provider: 'p', peakStart: '', peakEnd: '' },
          { provider: 'p', peakStart: '00:00', peakEnd: '24:00' },
        ],
      }),
      [
        {
          provider: 'deepseek',
          model: 'deepseek-v4.1-flash',
          peakStart: '09:00',
          peakEnd: '17:00',
          offPeakStart: '17:00',
          offPeakEnd: '09:00',
        },
        { provider: 'p', model: '', peakStart: '', peakEnd: '', offPeakStart: '', offPeakEnd: '' },
        { provider: 'p', model: '', peakStart: '00:00', peakEnd: '24:00', offPeakStart: '', offPeakEnd: '' },
      ],
    )
  })

  it('yields no rows when nothing is saved yet', () => {
    assert.deepEqual(client.draftFrom(undefined), [])
    assert.deepEqual(client.draftFrom({}), [])
  })

  it('writes the whole rules array with one set op, trimmed, blank fields omitted', () => {
    assert.deepEqual(
      client.rulesToOps([
        {
          provider: ' deepseek ',
          model: '',
          peakStart: ' 09:00 ',
          peakEnd: '17:00',
          offPeakStart: '',
          offPeakEnd: '',
        },
        { provider: '', model: 'm', peakStart: '22:00', peakEnd: '06:00', offPeakStart: '06:00', offPeakEnd: '22:00' },
      ]),
      [{
        op: 'set',
        path: ['rules'],
        value: [
          { provider: 'deepseek', peakStart: '09:00', peakEnd: '17:00' },
          { model: 'm', peakStart: '22:00', peakEnd: '06:00', offPeakStart: '06:00', offPeakEnd: '22:00' },
        ],
      }],
    )
  })

  it('accepts same-day, overnight, full-day, complemented, inactive, and odd-hour drafts', () => {
    for (const row of [
      { provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '', offPeakEnd: '' },
      { provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '17:00', offPeakEnd: '09:00' },
      { provider: 'p', model: 'm', peakStart: '22:00', peakEnd: '06:00', offPeakStart: '06:00', offPeakEnd: '22:00' },
      { provider: 'p', model: 'm', peakStart: '00:00', peakEnd: '24:00', offPeakStart: '', offPeakEnd: '' },
      { provider: 'p', model: '', peakStart: '9:05', peakEnd: '17:07', offPeakStart: '', offPeakEnd: '' },
      { provider: 'p', model: '', peakStart: '', peakEnd: '', offPeakStart: '', offPeakEnd: '' },
    ]) {
      assert.deepEqual(client.draftErrors([row]), [], JSON.stringify(row))
    }
  })

  it('rejects a row with neither provider nor model', () => {
    assert.match(
      client.draftErrors([{ provider: ' ', model: '', peakStart: '09:00', peakEnd: '17:00' }]).join(),
      /provider or model/,
    )
  })

  it('rejects duplicate selectors after trimming', () => {
    assert.match(
      client.draftErrors([
        { provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00' },
        { provider: ' p ', model: ' m ', peakStart: '18:00', peakEnd: '19:00' },
      ]).join(),
      /duplicate/,
    )
  })

  it('rejects half-specified peak and off-peak pairs', () => {
    assert.match(
      client.draftErrors([{ provider: 'p', model: '', peakStart: '09:00', peakEnd: '' }]).join(),
      /peak start and peak end/,
    )
    assert.match(
      client.draftErrors([
        { provider: 'p', model: '', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '17:00', offPeakEnd: '' },
      ]).join(),
      /off-peak start and off-peak end/,
    )
    assert.match(
      client.draftErrors([
        { provider: 'p', model: '', peakStart: '', peakEnd: '', offPeakStart: '17:00', offPeakEnd: '09:00' },
      ]).join(),
      /need a peak window/,
    )
  })

  it('rejects malformed, out-of-range, and equal peak bounds', () => {
    assert.match(
      client.draftErrors([{ provider: 'p', peakStart: '25:00', peakEnd: '17:00' }]).join(),
      /peak start must be/,
    )
    assert.match(
      client.draftErrors([{ provider: 'p', peakStart: '24:00', peakEnd: '17:00' }]).join(),
      /peak start must be/,
    )
    assert.match(
      client.draftErrors([{ provider: 'p', peakStart: '09:00', peakEnd: '25:00' }]).join(),
      /peak end must be/,
    )
    assert.match(
      client.draftErrors([{ provider: 'p', peakStart: '10:00', peakEnd: '10:00' }]).join(),
      /must differ/,
    )
  })

  it('rejects an off-peak window that is not the exact complement', () => {
    const errors = client.draftErrors([
      { provider: 'p', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '17:00', offPeakEnd: '08:00' },
    ]).join()
    assert.match(errors, /exact complement/)
    assert.match(errors, /17:00–09:00/)
  })

  it('rejects explicit off-peak fields on a full-day peak', () => {
    assert.match(
      client.draftErrors([
        { provider: 'p', peakStart: '00:00', peakEnd: '24:00', offPeakStart: '00:00', offPeakEnd: '24:00' },
      ]).join(),
      /whole day/,
    )
  })
})

describe('catalog selectors', () => {
  const groups = [
    { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'a', name: 'Model A' }, { id: 'b', name: 'Model B' }] },
    { id: 'other', name: '', models: [{ id: 'b', name: 'Model B' }, { id: 'c', name: 'Model C' }] },
  ]

  it('lists providers and preserves a saved provider missing from the catalog', () => {
    assert.deepEqual(client.providerChoices(groups, 'gone'), [
      { value: 'deepseek', label: 'DeepSeek', unavailable: false },
      { value: 'other', label: 'other', unavailable: false },
      { value: 'gone', label: 'gone', unavailable: true },
    ])
  })

  it('scopes models to the selected provider, unions for any provider, and preserves saved models', () => {
    assert.deepEqual(client.modelChoices(groups, 'deepseek', ''), [
      { value: 'a', label: 'Model A', unavailable: false },
      { value: 'b', label: 'Model B', unavailable: false },
    ])
    assert.deepEqual(client.modelChoices(groups, '', ''), [
      { value: 'a', label: 'Model A', unavailable: false },
      { value: 'b', label: 'Model B', unavailable: false },
      { value: 'c', label: 'Model C', unavailable: false },
    ])
    assert.deepEqual(client.modelChoices(groups, 'deepseek', 'gone'), [
      { value: 'a', label: 'Model A', unavailable: false },
      { value: 'b', label: 'Model B', unavailable: false },
      { value: 'gone', label: 'gone', unavailable: true },
    ])
  })

  it('loads the catalog and reports host and thrown failures', async () => {
    assert.deepEqual(await client.loadCatalog(makeCatalog(groups)), { status: 'ready', groups })
    assert.deepEqual(
      await client.loadCatalog({ models: { catalog: async () => ({ ok: false, error: { code: 'E', message: 'bad' } }) } }),
      { status: 'error', error: 'E: bad' },
    )
    assert.deepEqual(
      await client.loadCatalog({ models: { catalog: async () => { throw new Error('boom') } } }),
      { status: 'error', error: 'boom' },
    )
  })
})

function fakeResponse(body, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

describe('status store', () => {
  it('loads status, toggles it, and publishes snapshots to subscribers', async () => {
    const calls = []
    let current = { ok: true, enabled: true, held: 1, pendingResumes: 2, utcTime: '10:00', nextChange: null }
    const store = client.createStatusStore({
      async fetch(url, init) {
        calls.push([url, init])
        if (url === client.TOGGLE_URL) current = { ...current, enabled: !current.enabled }
        return fakeResponse({ ...current })
      },
    })
    assert.equal(store.snapshot().status, 'loading')
    let events = 0
    const off = store.subscribe(() => { events += 1 })
    await store.refresh()
    assert.deepEqual(calls[0][0], client.STATUS_URL)
    assert.equal(store.snapshot().status, 'ready')
    assert.equal(store.snapshot().enabled, true)
    assert.equal(store.snapshot().held, 1)
    assert.equal(store.snapshot().pendingResumes, 2)
    assert.equal(store.snapshot().utcTime, '10:00')
    const afterRefresh = events
    await store.toggle()
    assert.deepEqual(calls[1][0], client.TOGGLE_URL)
    assert.equal(calls[1][1].method, 'POST')
    assert.equal(store.snapshot().enabled, false)
    assert.equal(store.snapshot().busy, false)
    assert.ok(events > afterRefresh)
    off()
  })

  it('reports HTTP and failure bodies without throwing, and retains a ready state on refresh errors', async () => {
    let fail = true
    const store = client.createStatusStore({
      async fetch(url) {
        if (fail) return fakeResponse({ ok: false, error: 'nope' }, false, 500)
        return fakeResponse({ ok: true, enabled: true })
      },
    })
    await store.refresh()
    assert.equal(store.snapshot().status, 'error')
    assert.match(store.snapshot().error, /nope/)
    fail = false
    await store.refresh()
    assert.equal(store.snapshot().status, 'ready')
    fail = true
    await store.refresh()
    assert.equal(store.snapshot().status, 'ready')
    assert.equal(store.snapshot().enabled, true)
    assert.match(store.snapshot().error, /nope/)
    assert.equal(store.snapshot().errorKind, 'read')
  })

  it('distinguishes a failed toggle, keeps the error, and reconciles the persisted state', async () => {
    let statusCalls = 0
    const store = client.createStatusStore({
      async fetch(url) {
        if (url === client.STATUS_URL) {
          statusCalls += 1
          return fakeResponse({ ok: true, enabled: statusCalls === 1 })
        }
        return fakeResponse({ ok: false, error: 'toggle failed' }, false, 500)
      },
    })
    await store.refresh()
    await store.toggle()
    assert.equal(statusCalls, 2)
    assert.equal(store.snapshot().busy, false)
    assert.equal(store.snapshot().status, 'ready')
    assert.equal(store.snapshot().enabled, false)
    assert.match(store.snapshot().error, /toggle failed/)
    assert.equal(store.snapshot().errorKind, 'toggle')
  })

  it('ignores a stale status response that resolves after a toggle', async () => {
    let resolveRead
    let readCalls = 0
    const store = client.createStatusStore({
      fetch(url) {
        if (url === client.STATUS_URL) {
          readCalls += 1
          return new Promise((resolve) => {
            resolveRead = () => resolve(fakeResponse({ ok: true, enabled: true }))
          })
        }
        return Promise.resolve(fakeResponse({ ok: true, enabled: false }))
      },
    })
    const pending = store.refresh()
    await store.toggle()
    assert.equal(store.snapshot().enabled, false)
    resolveRead()
    await pending
    assert.equal(readCalls, 1)
    assert.equal(store.snapshot().enabled, false)
    assert.equal(store.snapshot().error, '')
  })

  it('ignores a second toggle while the first is in flight', async () => {
    let resolveToggle
    let toggles = 0
    const store = client.createStatusStore({
      fetch() {
        if (toggles === 0) {
          return new Promise((resolve) => {
            resolveToggle = () => resolve(fakeResponse({ ok: true, enabled: false }))
          })
        }
        toggles += 1
        return Promise.resolve(fakeResponse({ ok: true, enabled: true }))
      },
    })
    const first = store.toggle()
    assert.equal(store.snapshot().busy, true)
    await store.toggle()
    assert.equal(toggles, 0)
    resolveToggle()
    await first
    assert.equal(store.snapshot().busy, false)
  })

  it('disposes subscribers and ignores later toggles', async () => {
    let resolves = 0
    const store = client.createStatusStore({
      async fetch() {
        resolves += 1
        return fakeResponse({ ok: true, enabled: true })
      },
    })
    let events = 0
    store.subscribe(() => { events += 1 })
    store.dispose()
    await store.refresh()
    assert.equal(events, 0)
    await store.toggle()
    assert.equal(resolves, 1)
  })
})

describe('sidebar button render', () => {
  function storeWith(enabled, overrides = {}) {
    return {
      snapshot: () => ({
        status: 'ready',
        enabled,
        held: 0,
        pendingResumes: 0,
        utcTime: '10:00',
        nextChange: null,
        error: '',
        errorKind: null,
        busy: false,
        ...overrides,
      }),
      subscribe: () => () => {},
      refresh: async () => {},
      toggle: async () => {},
    }
  }

  it('renders a wide labelled button with aria-pressed reflecting the state', () => {
    const on = client.PeakHoursButton({ t: (key) => key, wide: true, store: storeWith(true) })
    assert.equal(on.type, 'button')
    assert.equal(on.props['aria-pressed'], true)
    assert.equal(on.props.disabled, false)
    assert.match(textOf(on), /buttonLabel/)
    assert.match(textOf(on), /buttonOn/)
    assert.equal(on.children[1].children[0].children[0], 'buttonLabel')
    assert.equal(on.children[1].children[1].children[0], 'buttonOn')

    const off = client.PeakHoursButton({ t: (key) => key, wide: false, store: storeWith(false) })
    assert.equal(off.props['aria-pressed'], false)
    assert.equal(off.props['aria-label'], 'buttonAria: buttonOff')
    assert.match(off.props.title, /buttonHintOff/)
    assert.equal(off.children[1], null)
  })

  it('shows a loading label and disables with no store', () => {
    const button = client.PeakHoursButton({ t: (key) => key, wide: true, store: undefined })
    assert.equal(button.props.disabled, true)
    assert.equal(button.props['aria-pressed'], undefined)
    assert.match(textOf(button), /buttonLoading/)
  })

  it('shows visible retry and error feedback when the status cannot be read', () => {
    const store = storeWith(false, { status: 'error', error: 'offline', errorKind: 'read' })
    let refreshes = 0
    let toggles = 0
    store.refresh = async () => { refreshes += 1 }
    store.toggle = async () => { toggles += 1 }
    const button = client.PeakHoursButton({ t: (key) => key, wide: true, store })
    assert.equal(button.props.disabled, false)
    assert.equal(button.props['aria-pressed'], undefined)
    assert.match(textOf(button), /buttonRetry/)
    assert.match(button.props.title, /buttonError/)
    assert.match(button.props.title, /offline/)
    assert.match(button.props.title, /offline\. buttonConfigureHint/)
    assert.match(button.props.title, /buttonConfigureHint/)
    button.props.onClick()
    assert.equal(refreshes, 1)
    assert.equal(toggles, 0)
  })

  it('announces a failed toggle and retries read before the next toggle', () => {
    const store = storeWith(true, { error: 'denied', errorKind: 'toggle' })
    let refreshes = 0
    let toggles = 0
    store.refresh = async () => { refreshes += 1 }
    store.toggle = async () => { toggles += 1 }
    const button = client.PeakHoursButton({ t: (key) => key, wide: true, store })
    assert.equal(button.props['aria-pressed'], true)
    assert.match(textOf(button), /buttonRetry/)
    assert.match(button.props.title, /buttonToggleError/)
    assert.match(button.props.title, /denied/)
    assert.match(button.props.title, /denied\. buttonConfigureHint/)
    button.props.onClick()
    assert.equal(refreshes, 1)
    assert.equal(toggles, 0)
  })

  it('shows saving feedback while a toggle is in flight', () => {
    const button = client.PeakHoursButton({
      t: (key) => key,
      wide: true,
      store: storeWith(true, { busy: true }),
    })
    assert.equal(button.props.disabled, true)
    assert.equal(button.props['aria-busy'], true)
    assert.match(textOf(button), /buttonSaving/)
  })

  it('toggles a ready status and includes the next change and setup hint in its title', () => {
    const store = storeWith(true, { nextChange: '2026-12-17T23:05:00.000Z' })
    let toggles = 0
    store.toggle = async () => { toggles += 1 }
    const t = (key, params) => (params && params.time ? key + ' ' + params.time : key)
    const button = client.PeakHoursButton({ t, wide: true, store })
    assert.match(button.props.title, /23:05/)
    assert.match(button.props.title, /buttonConfigureHint/)
    button.props.onClick()
    assert.equal(toggles, 1)
  })
})

describe('config page and save helper', () => {
  it('distinguishes a loading form from an unavailable one', () => {
    const loading = client.RulesPage({
      view: 'config',
      t: (key) => key,
      form: { state: { status: 'loading' } },
      remote: makeCatalog([]),
    })
    assert.match(textOf(loading), /loading/)
    const unavailable = client.RulesPage({ view: 'config', t: (key) => key, form: null, remote: makeCatalog([]) })
    assert.match(textOf(unavailable), /unavailable/)
  })

  it('turns an accepted, rejected, and failed config mutation into a save result', async () => {
    assert.deepEqual(
      await client.saveRules({ mutate: async () => true }, [], 1),
      { accepted: true, error: '' },
    )
    assert.deepEqual(
      await client.saveRules({ mutate: async () => false }, [], 1),
      { accepted: false, error: '' },
    )
    assert.deepEqual(
      await client.saveRules({ mutate: async () => { throw new Error('denied') } }, [], 1),
      { accepted: false, error: 'denied' },
    )
  })

  it('formats UTC instants and rejects malformed ones for the next-change hint', () => {
    assert.equal(client.utcClock('2026-12-17T23:05:00.000Z'), '23:05')
    assert.equal(client.utcClock('not-a-date'), '')
    assert.equal(client.utcClock(null), '')
  })
})
