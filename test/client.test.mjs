import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'

const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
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

function findAll(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, found)
    return found
  }
  if (predicate(node)) found.push(node)
  if (Array.isArray(node.children)) {
    for (const child of node.children) findAll(child, predicate, found)
  }
  return found
}

function findOne(node, predicate) {
  return findAll(node, predicate)[0]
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
    assert.equal(button.props.remote, ctx.remote)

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
          windows: '',
          weekdays: '',
          holidays: '',
        },
        { provider: 'p', model: '', peakStart: '', peakEnd: '', offPeakStart: '', offPeakEnd: '', windows: '', weekdays: '', holidays: '' },
        { provider: 'p', model: '', peakStart: '00:00', peakEnd: '24:00', offPeakStart: '', offPeakEnd: '', windows: '', weekdays: '', holidays: '' },
      ],
    )
  })

  it('yields no rows when nothing is saved yet', () => {
    assert.deepEqual(client.draftFrom(undefined), [])
    assert.deepEqual(client.draftFrom({}), [])
  })

  it('renders multi-window rules as editable windows, weekday masks, and holiday text', () => {
    assert.deepEqual(client.draftFrom({
      rules: [{
        provider: 'p',
        model: 'm',
        windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
        weekdays: [1, 2, 3, 4, 5],
        holidays: ['2026-01-01', '2026-02-16'],
      }],
    }), [{
      provider: 'p',
      model: 'm',
      peakStart: '',
      peakEnd: '',
      offPeakStart: '',
      offPeakEnd: '',
      windows: '01:00–04:00, 06:00–10:00',
      weekdays: '1, 2, 3, 4, 5',
      holidays: '2026-01-01, 2026-02-16',
    }])
  })

  it('writes windows, weekdays, and holidays back as structured rule fields', () => {
    assert.deepEqual(client.rulesToOps([{
      provider: ' p ',
      model: '',
      peakStart: '',
      peakEnd: '',
      offPeakStart: '',
      offPeakEnd: '',
      windows: '01:00–04:00, 06:00–10:00',
      weekdays: '1-5',
      holidays: '2026-01-01, 2026-02-16',
    }]), [{
      op: 'set',
      path: ['rules'],
      value: [{
        provider: 'p',
        windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
        weekdays: [1, 2, 3, 4, 5],
        holidays: ['2026-01-01', '2026-02-16'],
      }],
    }])
  })

  it('parses window lists, weekday masks, holiday dates, and weekday labels', () => {
    assert.deepEqual(client.parseWindowListText(' 01:00-04:00, 06:00–10:00 '), {
      valid: true,
      error: '',
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
    })
    assert.equal(client.parseWindowListText('').valid, false)
    assert.equal(client.parseWindowListText('01:00').valid, false)
    assert.equal(client.parseWindowListText('01:00-01:00').valid, false)
    assert.equal(client.parseWindowListText('24:00-04:00').valid, false)

    assert.deepEqual(client.parseWeekdaysText(''), { valid: true, days: [1, 2, 3, 4, 5, 6, 7] })
    assert.deepEqual(client.parseWeekdaysText('Mon-Fri'), { valid: true, days: [1, 2, 3, 4, 5] })
    assert.deepEqual(client.parseWeekdaysText('mon-sun'), { valid: true, days: [1, 2, 3, 4, 5, 6, 7] })
    assert.deepEqual(client.parseWeekdaysText('5, 1, 1'), { valid: true, days: [1, 5] })
    for (const bad of ['0', '8', 'fri-mon', '1--5', 'nope']) {
      assert.equal(client.parseWeekdaysText(bad).valid, false, bad)
    }

    assert.deepEqual(client.parseHolidaysText('2026-01-01, 2026-01-01'), {
      valid: true,
      holidays: ['2026-01-01'],
    })
    assert.deepEqual(client.parseHolidaysText(''), { valid: true, holidays: [] })
    for (const bad of ['2026-02-30', '01-01-2026', '2026-1-1']) {
      assert.equal(client.parseHolidaysText(bad).valid, false, bad)
    }

    assert.equal(client.weekdayMaskLabel([1, 2, 3, 4, 5]), 'Mon-Fri')
    assert.equal(client.weekdayMaskLabel([1, 2, 3, 4, 5, 6, 7]), '')
    assert.equal(client.weekdayMaskLabel([5]), 'Fri')
  })

  it('rejects mixing windows with legacy fields and malformed masks in the table', () => {
    assert.match(
      client.draftErrors([{
        provider: 'p', model: '', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '', offPeakEnd: '',
        windows: '01:00-04:00', weekdays: '', holidays: '',
      }]).join(),
      /cannot both be set/,
    )
    assert.match(
      client.draftErrors([{
        provider: 'p', model: '', peakStart: '', peakEnd: '', offPeakStart: '04:00', offPeakEnd: '01:00',
        windows: '01:00-04:00', weekdays: '', holidays: '',
      }]).join(),
      /derived/,
    )
    assert.match(
      client.draftErrors([{
        provider: 'p', model: '', peakStart: '', peakEnd: '', offPeakStart: '', offPeakEnd: '',
        windows: '01:00-01:00', weekdays: '', holidays: '',
      }]).join(),
      /peak windows must be/,
    )
    assert.match(
      client.draftErrors([{
        provider: 'p', model: '', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '', offPeakEnd: '',
        windows: '', weekdays: '0', holidays: '',
      }]).join(),
      /weekdays must use/,
    )
    assert.match(
      client.draftErrors([{
        provider: 'p', model: '', peakStart: '09:00', peakEnd: '17:00', offPeakStart: '', offPeakEnd: '',
        windows: '', weekdays: '', holidays: '2026-02-30',
      }]).join(),
      /holidays must be/,
    )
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
    const disposed = await store.saveSchedule({ action: 'set', provider: 'p', peakStart: '09:00', peakEnd: '17:00' })
    assert.equal(disposed.ok, false)
    assert.equal(resolves, 1)
  })

  it('keeps rules from each status payload and retains previous rules when omitted', async () => {
    let current = {
      ok: true,
      enabled: true,
      held: 0,
      pendingResumes: 0,
      utcTime: '10:00',
      nextChange: null,
      rules: [{ provider: 'claude', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' }],
    }
    const store = client.createStatusStore({
      async fetch() {
        return fakeResponse({ ...current })
      },
    })
    assert.deepEqual(store.snapshot().rules, [])
    await store.refresh()
    assert.deepEqual(store.snapshot().rules.map((rule) => rule.provider), ['claude'])
    current = { ok: true, enabled: true, held: 0, pendingResumes: 0, utcTime: '10:05', nextChange: null }
    await store.refresh()
    assert.deepEqual(store.snapshot().rules.map((rule) => rule.provider), ['claude'])
  })

  it('posts a schedule change and applies the returned status and rules', async () => {
    const calls = []
    let current = { ok: true, enabled: true, held: 0, pendingResumes: 0, utcTime: '10:00', nextChange: null, rules: [] }
    const store = client.createStatusStore({
      async fetch(url, init) {
        calls.push([url, init])
        if (url === client.STATUS_URL) return fakeResponse({ ...current })
        if (url === client.SCHEDULE_URL) {
          const payload = JSON.parse(init.body)
          current = {
            ...current,
            rules: [{
              provider: payload.provider || null,
              model: payload.model || null,
              active: true,
              peakStart: payload.peakStart,
              peakEnd: payload.peakEnd,
              offPeakStart: '17:00',
              offPeakEnd: '09:00',
            }],
          }
          return fakeResponse({ ok: true, ...current })
        }
        throw new Error('unexpected URL ' + url)
      },
    })
    await store.refresh()
    const payload = { action: 'set', provider: 'claude', model: '', peakStart: '09:00', peakEnd: '17:00' }
    const result = await store.saveSchedule(payload)
    assert.deepEqual(result, { ok: true, error: '' })
    assert.equal(calls.length, 2)
    assert.equal(calls[1][0], client.SCHEDULE_URL)
    assert.equal(calls[1][1].method, 'POST')
    assert.equal(calls[1][1].headers['content-type'], 'application/json')
    assert.deepEqual(JSON.parse(calls[1][1].body), payload)
    assert.equal(store.snapshot().busy, false)
    assert.equal(store.snapshot().error, '')
    assert.equal(store.snapshot().rules.length, 1)
    assert.equal(store.snapshot().rules[0].provider, 'claude')
    assert.equal(store.snapshot().rules[0].peakStart, '09:00')
  })

  it('reports schedule failures without a global error and reconciles status silently', async () => {
    let statusCalls = 0
    const store = client.createStatusStore({
      async fetch(url) {
        if (url === client.STATUS_URL) {
          statusCalls += 1
          return fakeResponse({
            ok: true,
            enabled: true,
            utcTime: '10:00',
            rules: [{ provider: 'claude', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' }],
          })
        }
        return fakeResponse({ ok: false, error: 'invalid window' }, false, 400)
      },
    })
    await store.refresh()
    const result = await store.saveSchedule({
      action: 'set',
      provider: 'claude',
      model: '',
      peakStart: '09:00',
      peakEnd: '09:00',
    })
    assert.deepEqual(result, { ok: false, error: 'invalid window' })
    assert.equal(statusCalls, 2)
    assert.equal(store.snapshot().busy, false)
    assert.equal(store.snapshot().status, 'ready')
    assert.equal(store.snapshot().error, '')
    assert.equal(store.snapshot().rules[0].provider, 'claude')
  })

  it('keeps the failure result when schedule reconciliation also fails', async () => {
    let statusCalls = 0
    const store = client.createStatusStore({
      async fetch(url) {
        if (url === client.STATUS_URL) {
          statusCalls += 1
          if (statusCalls === 1) {
            return fakeResponse({ ok: true, enabled: true, rules: [{ provider: 'claude', active: true, peakStart: '09:00', peakEnd: '17:00' }] })
          }
          return fakeResponse({ ok: false, error: 'offline' }, false, 500)
        }
        return fakeResponse({ ok: false, error: 'save failed' }, false, 500)
      },
    })
    await store.refresh()
    const result = await store.saveSchedule({ action: 'remove', provider: 'claude', model: '' })
    assert.deepEqual(result, { ok: false, error: 'save failed' })
    assert.equal(statusCalls, 2)
    assert.equal(store.snapshot().busy, false)
    assert.equal(store.snapshot().status, 'ready')
    assert.equal(store.snapshot().error, '')
    assert.equal(store.snapshot().rules[0].provider, 'claude')
  })

  it('ignores a concurrent schedule change while one is in flight', async () => {
    let scheduleCalls = 0
    let resolveSchedule
    const store = client.createStatusStore({
      fetch(url) {
        if (url === client.STATUS_URL) {
          return Promise.resolve(fakeResponse({ ok: true, enabled: true, rules: [] }))
        }
        scheduleCalls += 1
        return new Promise((resolve) => {
          resolveSchedule = () => resolve(fakeResponse({
            ok: true,
            enabled: true,
            rules: [{ provider: 'claude', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' }],
          }))
        })
      },
    })
    await store.refresh()
    const first = store.saveSchedule({ action: 'set', provider: 'claude', peakStart: '09:00', peakEnd: '17:00' })
    assert.equal(store.snapshot().busy, true)
    const second = await store.saveSchedule({ action: 'set', provider: 'claude', peakStart: '10:00', peakEnd: '11:00' })
    assert.equal(second.ok, false)
    assert.match(second.error, /progress/)
    assert.equal(scheduleCalls, 1)
    resolveSchedule()
    assert.deepEqual(await first, { ok: true, error: '' })
    assert.equal(store.snapshot().busy, false)
    assert.equal(store.snapshot().rules[0].peakStart, '09:00')
  })

  it('ignores a stale status read that resolves after a schedule save', async () => {
    let resolveRead
    let statusCalls = 0
    const store = client.createStatusStore({
      fetch(url) {
        if (url === client.STATUS_URL) {
          statusCalls += 1
          return new Promise((resolve) => {
            resolveRead = () => resolve(fakeResponse({ ok: true, enabled: true, rules: [] }))
          })
        }
        return Promise.resolve(fakeResponse({
          ok: true,
          enabled: true,
          rules: [{ provider: 'claude', model: null, active: true, peakStart: '22:00', peakEnd: '06:00' }],
        }))
      },
    })
    const pendingRead = store.refresh()
    const result = await store.saveSchedule({ action: 'set', provider: 'claude', peakStart: '22:00', peakEnd: '06:00' })
    assert.deepEqual(result, { ok: true, error: '' })
    resolveRead()
    await pendingRead
    assert.equal(statusCalls, 1)
    assert.equal(store.snapshot().rules[0].peakStart, '22:00')
    assert.equal(store.snapshot().error, '')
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
        rules: [],
        error: '',
        errorKind: null,
        busy: false,
        ...overrides,
      }),
      subscribe: () => () => {},
      refresh: async () => {},
      toggle: async () => {},
      saveSchedule: async () => ({ ok: true, error: '' }),
    }
  }

  it('renders a wide closed dropdown trigger in a fragment with styles and a chevron', () => {
    const on = client.PeakHoursButton({ t: (key) => key, wide: true, store: storeWith(true) })
    assert.equal(on.type, 'fragment')
    assert.equal(on.children[0].type, 'style')
    const trigger = on.children[1]
    assert.equal(trigger.type, 'button')
    assert.equal(trigger.props.disabled, false)
    assert.equal(trigger.props['aria-haspopup'], 'dialog')
    assert.equal(trigger.props['aria-expanded'], false)
    assert.equal(trigger.props['aria-controls'], 'peak-hours-panel')
    assert.equal(trigger.props['aria-pressed'], undefined)
    assert.match(textOf(trigger), /buttonLabel/)
    assert.match(textOf(trigger), /buttonOn/)
    assert.equal(trigger.children[1].children[0].children[0], 'buttonLabel')
    assert.equal(trigger.children[1].children[1].children[0], 'buttonOn')
    const chevron = trigger.children[1].children[2]
    assert.equal(chevron.type, 'span')
    assert.match(chevron.props.style.transform, /none/)
    assert.equal(on.children[2], null)

    const off = client.PeakHoursButton({ t: (key) => key, wide: false, store: storeWith(false) })
    const offTrigger = off.children[1]
    assert.equal(offTrigger.props['aria-haspopup'], 'dialog')
    assert.equal(offTrigger.props['aria-expanded'], false)
    assert.equal(offTrigger.props['aria-label'], 'buttonAria: buttonOff')
    assert.match(offTrigger.props.title, /buttonHintOff/)
    assert.equal(offTrigger.children[1], null)
  })

  it('shows a loading label and disables with no store', () => {
    const button = client.PeakHoursButton({ t: (key) => key, wide: true, store: undefined })
    const trigger = button.children[1]
    assert.equal(trigger.props.disabled, true)
    assert.equal(trigger.props['aria-pressed'], undefined)
    assert.match(textOf(trigger), /buttonLoading/)
  })

  it('shows visible retry and error feedback when the status cannot be read', () => {
    const store = storeWith(false, { status: 'error', error: 'offline', errorKind: 'read' })
    let refreshes = 0
    let toggles = 0
    store.refresh = async () => { refreshes += 1 }
    store.toggle = async () => { toggles += 1 }
    const button = client.PeakHoursButton({ t: (key) => key, wide: true, store })
    const trigger = button.children[1]
    assert.equal(trigger.props.disabled, false)
    assert.equal(trigger.props['aria-pressed'], undefined)
    assert.match(textOf(trigger), /buttonRetry/)
    assert.match(trigger.props.title, /buttonError/)
    assert.match(trigger.props.title, /offline/)
    assert.match(trigger.props.title, /offline\. buttonConfigureHint/)
    assert.match(trigger.props.title, /buttonConfigureHint/)
    trigger.props.onClick()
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
    const trigger = button.children[1]
    assert.equal(trigger.props['aria-pressed'], undefined)
    assert.match(textOf(trigger), /buttonRetry/)
    assert.match(trigger.props.title, /buttonToggleError/)
    assert.match(trigger.props.title, /denied/)
    assert.match(trigger.props.title, /denied\. buttonConfigureHint/)
    trigger.props.onClick()
    assert.equal(refreshes, 1)
    assert.equal(toggles, 0)
  })

  it('shows saving feedback while a toggle is in flight', () => {
    const button = client.PeakHoursButton({
      t: (key) => key,
      wide: true,
      store: storeWith(true, { busy: true }),
    })
    const trigger = button.children[1]
    assert.equal(trigger.props.disabled, true)
    assert.equal(trigger.props['aria-busy'], true)
    assert.match(textOf(trigger), /buttonSaving/)
  })

  it('opens the settings panel on click and includes the next change and setup hint in its title', () => {
    const store = storeWith(true, { nextChange: '2026-12-17T23:05:00.000Z' })
    let refreshes = 0
    let toggles = 0
    store.refresh = async () => { refreshes += 1 }
    store.toggle = async () => { toggles += 1 }
    const t = (key, params) => (params && params.time ? key + ' ' + params.time : key)
    const button = client.PeakHoursButton({ t, wide: true, store })
    const trigger = button.children[1]
    assert.match(trigger.props.title, /23:05/)
    assert.match(trigger.props.title, /buttonConfigureHint/)
    trigger.props.onClick()
    assert.equal(refreshes, 1)
    assert.equal(toggles, 0)
  })
})

function keyT(key, params) {
  if (!params) return key
  const values = Object.values(params).filter((value) => value !== '' && value !== null && value !== undefined)
  return values.length ? key + ' ' + values.join(' ') : key
}

describe('schedule window parsing', () => {
  it('accepts same-day, overnight, full-day, and odd-hour text and normalizes it', () => {
    const day = client.parseScheduleWindow('09:00', '17:00')
    assert.equal(day.valid, true)
    assert.equal(day.error, '')
    assert.equal(day.startText, '09:00')
    assert.equal(day.endText, '17:00')
    assert.equal(day.startMinutes, 540)
    assert.equal(day.endMinutes, 1020)
    assert.equal(day.overnight, false)

    const overnight = client.parseScheduleWindow('22:00', '06:00')
    assert.equal(overnight.valid, true)
    assert.equal(overnight.overnight, true)
    assert.equal(overnight.startText, '22:00')
    assert.equal(overnight.endText, '06:00')

    const full = client.parseScheduleWindow('00:00', '24:00')
    assert.equal(full.valid, true)
    assert.equal(full.endText, '24:00')
    assert.equal(full.endMinutes, 1440)
    assert.equal(full.overnight, false)

    const odd = client.parseScheduleWindow(' 9:05 ', '17:07')
    assert.equal(odd.valid, true)
    assert.equal(odd.startText, '09:05')
    assert.equal(odd.endText, '17:07')
    assert.equal(odd.startMinutes, 545)
    assert.equal(odd.endMinutes, 1027)
  })

  it('reports required, malformed, range, and equal-bound errors', () => {
    assert.equal(client.parseScheduleWindow('', '17:00').error, 'editorErrorRequired')
    assert.equal(client.parseScheduleWindow('09:00', '').error, 'editorErrorRequired')
    assert.equal(client.parseScheduleWindow('24:00', '17:00').error, 'editorErrorStart')
    assert.equal(client.parseScheduleWindow('25:00', '17:00').error, 'editorErrorStart')
    assert.equal(client.parseScheduleWindow('9:60', '17:00').error, 'editorErrorStart')
    assert.equal(client.parseScheduleWindow('09:00', '25:00').error, 'editorErrorEnd')
    assert.equal(client.parseScheduleWindow('09:00', '9:60').error, 'editorErrorEnd')
    assert.equal(client.parseScheduleWindow('09:00', '09:00').error, 'editorErrorSame')
    assert.equal(client.parseScheduleWindow('9:00', '9:00').error, 'editorErrorSame')
    for (const invalid of [
      client.parseScheduleWindow('', '17:00'),
      client.parseScheduleWindow('24:00', '17:00'),
      client.parseScheduleWindow('09:00', '25:00'),
      client.parseScheduleWindow('09:00', '09:00'),
    ]) {
      assert.equal(invalid.valid, false)
    }
  })
})

describe('provider tree', () => {
  const groups = [
    { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'a', name: 'Model A' }, { id: 'b' }] },
    { id: 'other', name: '', models: [{ id: 'b', name: 'Model B' }, { id: 'c', name: 'Model C' }] },
  ]
  const rules = [
    { provider: 'deepseek', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' },
    { provider: 'deepseek', model: 'a', active: true, peakStart: '22:00', peakEnd: '06:00' },
    { provider: 'other', model: 'c', active: false, peakStart: null, peakEnd: null },
    { provider: null, model: 'b', active: true, peakStart: '01:00', peakEnd: '02:00' },
    { provider: 'gone', model: null, active: true, peakStart: '03:00', peakEnd: '04:00' },
    { provider: 'stale', model: 'old', active: false, peakStart: null, peakEnd: null },
  ]

  it('orders catalog providers first, keeps rule-only providers/models, and resolves precedence', () => {
    const tree = client.buildProviderTree(groups, rules)
    assert.deepEqual(tree.providers.map((provider) => provider.id), ['deepseek', 'other', 'gone', 'stale'])
    assert.deepEqual(tree.providers.map((provider) => provider.label), ['DeepSeek', 'other', 'gone', 'stale'])
    assert.deepEqual(tree.providers.map((provider) => provider.models.map((model) => model.id)), [
      ['a', 'b'],
      ['b', 'c'],
      [],
      ['old'],
    ])
    assert.deepEqual(tree.shared.map((item) => item.model), ['b'])
    assert.equal(tree.shared[0].label, 'Model B')
    assert.equal(tree.shared[0].rule.peakStart, '01:00')

    const deepseek = tree.providers[0]
    assert.equal(deepseek.rule.peakStart, '09:00')
    const modelA = deepseek.models[0]
    assert.equal(modelA.label, 'Model A')
    assert.equal(modelA.rule.peakStart, '22:00')
    assert.equal(modelA.inheritedRule, deepseek.rule)
    assert.equal(modelA.inheritedSource, 'provider')
    assert.equal(modelA.effectiveRule, modelA.rule)
    assert.equal(modelA.effectiveSource, 'model')

    const modelB = deepseek.models[1]
    assert.equal(modelB.label, 'Model B')
    assert.equal(modelB.rule, null)
    assert.equal(modelB.sharedRule.peakStart, '01:00')
    assert.equal(modelB.providerRule, deepseek.rule)
    assert.equal(modelB.inheritedRule, modelB.sharedRule)
    assert.equal(modelB.inheritedSource, 'shared')
    assert.equal(modelB.effectiveRule, modelB.sharedRule)
    assert.equal(modelB.effectiveSource, 'shared')

    const other = tree.providers[1]
    assert.equal(other.rule, null)
    assert.equal(other.models[0].sharedRule.peakStart, '01:00')
    assert.equal(other.models[0].effectiveSource, 'shared')
    const modelC = other.models[1]
    assert.equal(modelC.rule.active, false)
    assert.equal(modelC.sharedRule, null)
    assert.equal(modelC.providerRule, null)
    assert.equal(modelC.effectiveSource, 'model')

    const gone = tree.providers[2]
    assert.equal(gone.rule.peakStart, '03:00')
    assert.equal(tree.providers[3].rule, null)
    const old = tree.providers[3].models[0]
    assert.equal(old.label, 'old')
    assert.equal(old.effectiveRule.active, false)
    assert.equal(old.effectiveSource, 'model')
  })

  it('deduplicates catalog entries and skips malformed rules', () => {
    const tree = client.buildProviderTree(
      [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }, { id: 'm', name: 'Other' }] }],
      [
        { provider: 'p', model: 'm', active: true, peakStart: '09:00', peakEnd: '10:00' },
        { provider: '', model: '', active: true, peakStart: '09:00', peakEnd: '10:00' },
        null,
      ],
    )
    assert.equal(tree.providers.length, 1)
    assert.equal(tree.providers[0].models.length, 1)
    assert.equal(tree.providers[0].models[0].label, 'M')
    assert.deepEqual(tree.shared, [])
    assert.deepEqual(client.buildProviderTree(undefined, undefined), { providers: [], shared: [] })
  })
})

describe('schedule list render', () => {
  const groups = [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      models: [{ id: 'a', name: 'Model A' }, { id: 'b', name: 'Model B' }, { id: 'd', name: 'Model D' }],
    },
    { id: 'other', name: 'Other', models: [{ id: 'b', name: 'Model B' }, { id: 'c', name: 'Model C' }] },
  ]
  const rules = [
    { provider: 'deepseek', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' },
    { provider: 'deepseek', model: 'a', active: true, peakStart: '22:00', peakEnd: '06:00' },
    { provider: 'other', model: 'c', active: false, peakStart: null, peakEnd: null },
    { provider: null, model: 'b', active: true, peakStart: '01:00', peakEnd: '02:00' },
    { provider: 'gone', model: null, active: true, peakStart: '03:00', peakEnd: '04:00' },
    { provider: 'stale', model: null, active: false, peakStart: null, peakEnd: null },
    { provider: 'stale', model: 'old', active: false, peakStart: null, peakEnd: null },
  ]

  function setup(overrides = {}) {
    const selected = []
    const toggled = []
    let retried = 0
    const tree = overrides.tree ?? client.buildProviderTree(groups, rules)
    const node = client.ScheduleList({
      t: keyT,
      tree,
      catalog: overrides.catalog ?? { status: 'ready', groups },
      expanded: overrides.expanded ?? { deepseek: true },
      onToggleExpand: (id) => toggled.push(id),
      onSelect: (selection) => selected.push(selection),
      onRetryCatalog: () => { retried += 1 },
      disabled: overrides.disabled ?? false,
    })
    return { node, selected, toggled, retried: () => retried }
  }

  it('lists providers and expanded models with exact, inherited, shared, and off indicators', () => {
    const { node } = setup()
    const text = textOf(node)
    assert.match(text, /panelHint/)
    assert.match(text, /providersHeading/)
    assert.match(text, /DeepSeek/)
    assert.match(text, /Model A/)
    assert.match(text, /Model B/)
    assert.match(text, /22:00–06:00 UTC/)
    assert.match(text, /09:00–17:00 UTC · scheduleInherited/)
    assert.match(text, /01:00–02:00 UTC · scheduleShared/)
    assert.match(text, /scheduleOff/)
    assert.match(text, /scheduleSet/)
    assert.match(text, /sharedHeading/)
    assert.doesNotMatch(text, /Model C/)
    assert.doesNotMatch(text, /other models/)
  })

  it('reports provider, model, and shared chip selections plus expansion toggles', () => {
    const { node, selected, toggled } = setup()
    const scheduleButtons = findAll(node, (entry) => entry.type === 'button' && entry.props && entry.props['data-ph-schedule'])
    const providerChip = scheduleButtons.find((button) =>
      button.props['data-ph-schedule'] === 'provider' && textOf(button) === '09:00–17:00 UTC')
    assert.ok(providerChip)
    providerChip.props.onClick()
    assert.equal(selected.length, 1)
    assert.equal(selected[0].kind, 'provider')
    assert.equal(selected[0].provider, 'deepseek')
    assert.equal(selected[0].model, '')
    assert.equal(selected[0].exactRule.peakStart, '09:00')

    const modelChip = scheduleButtons.find((button) =>
      button.props['data-ph-schedule'] === 'model' && /scheduleShared/.test(textOf(button)))
    assert.ok(modelChip)
    modelChip.props.onClick()
    assert.equal(selected.length, 2)
    assert.equal(selected[1].kind, 'model')
    assert.equal(selected[1].provider, 'deepseek')
    assert.equal(selected[1].model, 'b')
    assert.equal(selected[1].exactRule, null)

    const sharedChip = scheduleButtons.find((button) => button.props['data-ph-schedule'] === 'shared')
    assert.ok(sharedChip)
    sharedChip.props.onClick()
    assert.equal(selected.length, 3)
    assert.equal(selected[2].kind, 'shared')
    assert.equal(selected[2].provider, '')
    assert.equal(selected[2].model, 'b')
    assert.equal(selected[2].exactRule.peakStart, '01:00')

    const caret = findAll(node, (entry) => entry.type === 'button' && entry.props && entry.props['aria-expanded'] === true)[0]
    assert.ok(caret)
    caret.props.onClick()
    assert.deepEqual(toggled, ['deepseek'])
  })

  it('disables expansion and chip actions while controls are locked', () => {
    const { node, selected, toggled } = setup({ disabled: true })
    const scheduleChip = findAll(node, (entry) => entry.type === 'button' && entry.props && entry.props['data-ph-schedule'])[0]
    const caret = findAll(node, (entry) => entry.type === 'button' && entry.props && entry.props['aria-expanded'] === true)[0]
    assert.ok(scheduleChip)
    assert.equal(scheduleChip.props.disabled, true)
    assert.equal(caret.props.disabled, true)
    scheduleChip.props.onClick()
    caret.props.onClick()
    assert.equal(selected.length, 0)
    assert.equal(toggled.length, 0)
  })

  it('labels multi-window schedules with the weekday mask and holiday count', () => {
    const multiRules = [{
      provider: 'deepseek',
      model: null,
      active: true,
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    }]
    const tree = client.buildProviderTree(groups, multiRules)
    const node = client.ScheduleList({
      t: keyT,
      tree,
      catalog: { status: 'ready', groups },
      expanded: {},
      onToggleExpand: () => {},
      onSelect: () => {},
      onRetryCatalog: () => {},
      disabled: false,
    })
    const text = textOf(node)
    assert.match(text, /01:00–04:00, 06:00–10:00 UTC · Mon-Fri · scheduleHolidays 1/)
  })

  it('handles catalog loading, failure with retry, and empty catalog states while keeping saved rules', () => {
    const loading = setup({ catalog: { status: 'loading' }, expanded: {} })
    const loadingText = textOf(loading.node)
    assert.match(loadingText, /providersLoading/)
    assert.match(loadingText, /gone/)
    assert.equal(findAll(loading.node, (entry) => entry.type === 'button' && textOf(entry) === 'retry').length, 0)

    const failed = setup({ catalog: { status: 'error', error: 'offline' }, expanded: {} })
    const failedText = textOf(failed.node)
    assert.match(failedText, /catalogFailed/)
    assert.match(failedText, /offline\./)
    assert.match(failedText, /gone/)
    const retryButton = findAll(failed.node, (entry) => entry.type === 'button' && textOf(entry) === 'retry')[0]
    assert.ok(retryButton)
    retryButton.props.onClick()
    assert.equal(failed.retried(), 1)

    const empty = setup({ tree: client.buildProviderTree([], []), expanded: {} })
    assert.match(textOf(empty.node), /providersEmpty/)
    assert.doesNotMatch(textOf(empty.node), /providersHeading/)
  })
})

describe('schedule editor render', () => {
  function editorProps(overrides = {}) {
    const start = overrides.start ?? '09:00'
    const end = overrides.end ?? '17:00'
    return {
      t: keyT,
      target: { kind: 'model', provider: 'claude', providerLabel: 'Claude', model: 'opus', modelLabel: 'Opus' },
      start,
      end,
      window: client.parseScheduleWindow(start, end),
      saving: false,
      error: '',
      inheritedHint: '',
      inactiveHint: '',
      hasExactRule: true,
      disabled: false,
      onStartChange: () => {},
      onEndChange: () => {},
      onSave: () => {},
      onRemove: () => {},
      onBack: () => {},
      ...overrides,
    }
  }

  it('renders target context, focused time inputs, preview, and wired save/remove/back actions', () => {
    const calls = { start: [], end: [], save: 0, remove: 0, back: 0 }
    const node = client.ScheduleEditor(editorProps({
      inheritedHint: 'Inherited from Claude: 09:00–17:00 UTC.',
      onStartChange: (value) => calls.start.push(value),
      onEndChange: (value) => calls.end.push(value),
      onSave: () => { calls.save += 1 },
      onRemove: () => { calls.remove += 1 },
      onBack: () => { calls.back += 1 },
    }))
    const text = textOf(node)
    assert.match(text, /editorTargetModel Opus/)
    assert.match(text, /editorModelSubtitle Opus Claude/)
    assert.match(text, /editorBack/)
    assert.match(text, /peakStart/)
    assert.match(text, /peakEnd/)
    assert.match(text, /editorHint/)
    assert.match(text, /editorPreview 09:00 17:00/)
    assert.match(text, /Inherited from Claude: 09:00–17:00 UTC\./)
    assert.match(text, /editorSave/)
    assert.match(text, /editorRemove/)
    assert.match(text, /editorRemoveHint/)

    const inputs = findAll(node, (entry) => entry.type === 'input')
    assert.equal(inputs.length, 2)
    assert.equal(inputs[0].props.value, '09:00')
    assert.equal(inputs[0].props['aria-label'], 'peakStart')
    assert.equal(inputs[0].props.placeholder, 'HH:MM')
    assert.equal(inputs[0].props.maxLength, 5)
    assert.equal(inputs[0].props.spellCheck, false)
    assert.equal(inputs[0].props.autoComplete, 'off')
    assert.equal(inputs[0].props.autoFocus, true)
    assert.equal(inputs[1].props.value, '17:00')
    assert.equal(inputs[1].props['aria-label'], 'peakEnd')
    assert.equal(inputs[1].props.autoFocus, false)
    inputs[0].props.onChange({ target: { value: '22:00' } })
    inputs[1].props.onChange({ target: { value: '06:00' } })
    assert.deepEqual(calls.start, ['22:00'])
    assert.deepEqual(calls.end, ['06:00'])

    const saveButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorSave')
    assert.equal(saveButton.props.disabled, false)
    saveButton.props.onClick()
    assert.equal(calls.save, 1)
    const removeButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorRemove')
    removeButton.props.onClick()
    assert.equal(calls.remove, 1)
    const backButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorBack')
    backButton.props.onClick()
    assert.equal(calls.back, 1)
  })

  it('describes provider and shared targets and hides remove when no exact rule exists', () => {
    const providerNode = client.ScheduleEditor(editorProps({
      target: { kind: 'provider', provider: 'claude', providerLabel: 'Claude', model: '', modelLabel: '' },
      hasExactRule: false,
    }))
    const providerText = textOf(providerNode)
    assert.match(providerText, /editorTargetProvider/)
    assert.match(providerText, /editorProviderSubtitle Claude/)
    assert.equal(findOne(providerNode, (entry) => entry.type === 'button' && textOf(entry) === 'editorRemove'), undefined)
    assert.doesNotMatch(providerText, /editorRemoveHint/)

    const sharedNode = client.ScheduleEditor(editorProps({
      target: { kind: 'shared', provider: '', providerLabel: '', model: 'b', modelLabel: 'Model B' },
      hasExactRule: false,
    }))
    const sharedText = textOf(sharedNode)
    assert.match(sharedText, /editorTargetShared Model B/)
    assert.match(sharedText, /editorSharedSubtitle Model B/)
    assert.equal(findOne(sharedNode, (entry) => entry.type === 'button' && textOf(entry) === 'editorRemove'), undefined)
  })

  it('shows validation errors, disables save when invalid, and previews overnight windows', () => {
    const invalid = client.ScheduleEditor(editorProps({ start: '', end: '17:00' }))
    const invalidText = textOf(invalid)
    assert.match(invalidText, /editorErrorRequired/)
    assert.doesNotMatch(invalidText, /editorPreview/)
    const alert = findOne(invalid, (entry) => entry.props && entry.props.role === 'alert')
    assert.ok(alert)
    assert.equal(alert.type, 'p')
    const saveButton = findOne(invalid, (entry) => entry.type === 'button' && textOf(entry) === 'editorSave')
    assert.equal(saveButton.props.disabled, true)

    const overnight = client.ScheduleEditor(editorProps({
      start: '22:00',
      end: '06:00',
      hasExactRule: false,
      inactiveHint: 'This rule is currently off.',
    }))
    const overnightText = textOf(overnight)
    assert.match(overnightText, /editorPreviewOvernight 22:00 06:00/)
    assert.match(overnightText, /This rule is currently off\./)
    assert.equal(findOne(overnight, (entry) => entry.type === 'button' && textOf(entry) === 'editorRemove'), undefined)
  })

  it('locks fields and actions while saving and exposes the failure message', () => {
    const node = client.ScheduleEditor(editorProps({
      saving: true,
      error: 'Could not save the schedule. denied.',
    }))
    const text = textOf(node)
    assert.match(text, /saving/)
    assert.match(text, /Could not save the schedule\. denied\./)
    const saveButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'saving')
    assert.equal(saveButton.props.disabled, true)
    const removeButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorRemove')
    assert.equal(removeButton.props.disabled, true)
    const backButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorBack')
    assert.equal(backButton.props.disabled, true)
    for (const input of findAll(node, (entry) => entry.type === 'input')) {
      assert.equal(input.props.disabled, true)
    }
  })

  it('edits multiple windows, weekday toggles, holidays, and the DeepSeek preset', () => {
    const calls = { window: [], add: 0, remove: [], weekday: [], holidays: [], preset: 0, save: 0 }
    const node = client.ScheduleEditor(editorProps({
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidaysText: '2026-01-01, 2026-02-16',
      onWindowChange: (index, part, value) => calls.window.push([index, part, value]),
      onAddWindow: () => { calls.add += 1 },
      onRemoveWindow: (index) => calls.remove.push(index),
      onWeekdayToggle: (day) => calls.weekday.push(day),
      onHolidaysChange: (value) => calls.holidays.push(value),
      onApplyPreset: () => { calls.preset += 1 },
      onSave: () => { calls.save += 1 },
    }))
    const text = textOf(node)
    assert.match(text, /editorWindowStart 1/)
    assert.match(text, /editorWindowEnd 2/)
    assert.match(text, /01:00–04:00, 06:00–10:00/)
    assert.match(text, /editorPreviewWindows 01:00–04:00, 06:00–10:00 Mon-Fri/)
    assert.match(text, /editorPreviewHolidays 2/)
    assert.match(text, /Mon-Fri/)
    assert.match(text, /editorPresetDeepSeek/)
    assert.match(text, /editorAddWindow/)
    const inputs = findAll(node, (entry) => entry.type === 'input')
    assert.equal(inputs.length, 5)
    assert.equal(inputs[0].props.value, '01:00')
    assert.equal(inputs[0].props['aria-label'], 'editorWindowStart 1')
    assert.equal(inputs[1].props['aria-label'], 'editorWindowEnd 1')
    assert.equal(inputs[3].props.value, '06:00')
    assert.equal(inputs[4].props['aria-label'], 'editorWindowEnd 2')
    inputs[4].props.onChange({ target: { value: '11:00' } })
    assert.deepEqual(calls.window, [[1, 'end', '11:00']])
    const weekdayButton = findOne(node, (entry) => entry.type === 'button' && entry.props && entry.props['aria-label'] === 'editorWeekdayAria Fri')
    weekdayButton.props.onClick()
    assert.deepEqual(calls.weekday, [5])
    assert.equal(weekdayButton.props['aria-pressed'], true)
    const holidayInput = findOne(node, (entry) => entry.type === 'input' && entry.props['aria-label'] === 'editorHolidays')
    assert.equal(holidayInput.props.value, '2026-01-01, 2026-02-16')
    holidayInput.props.onChange({ target: { value: '2026-01-02' } })
    assert.deepEqual(calls.holidays, ['2026-01-02'])
    findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorAddWindow').props.onClick()
    assert.equal(calls.add, 1)
    const removeWindowButtons = findAll(node, (entry) => entry.type === 'button' && entry.props && /^editorRemoveWindow/.test(String(entry.props['aria-label'])))
    assert.equal(removeWindowButtons.length, 2)
    removeWindowButtons[1].props.onClick()
    assert.deepEqual(calls.remove, [1])
    findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorPresetDeepSeek').props.onClick()
    assert.equal(calls.preset, 1)
    findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorSave').props.onClick()
    assert.equal(calls.save, 1)
  })

  it('keeps the DeepSeek preset clickable when the current draft fields are invalid', () => {
    let preset = 0
    const node = client.ScheduleEditor(editorProps({
      start: '',
      end: '17:00',
      windows: [{ start: '', end: '17:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidaysText: '',
      onApplyPreset: () => { preset += 1 },
    }))
    const saveButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorSave')
    assert.equal(saveButton.props.disabled, true)
    const presetButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'editorPresetDeepSeek')
    assert.equal(presetButton.props.disabled, false)
    presetButton.props.onClick()
    assert.equal(preset, 1)
  })

  it('builds structured save and preset payloads from editor state', () => {
    const state = {
      kind: 'model',
      provider: 'deepseek',
      model: 'deepseek-v4.1-flash',
      windows: [
        { start: ' 1:00 ', end: '4:00' },
        { start: '06:00', end: '10:00' },
      ],
      weekdays: [1, 2, 3, 4, 5],
      holidaysText: '2026-01-01, 2026-02-16',
    }
    assert.deepEqual(client.editorSchedulePayload(state), {
      valid: true,
      error: '',
      payload: {
        action: 'set',
        provider: 'deepseek',
        model: 'deepseek-v4.1-flash',
        windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
        weekdays: [1, 2, 3, 4, 5],
        holidays: ['2026-01-01', '2026-02-16'],
      },
    })
    assert.deepEqual(client.editorPresetPayload({ kind: 'provider', provider: 'p', model: '' }), {
      action: 'set',
      provider: 'p',
      model: '',
      preset: 'deepseek',
    })
    const shared = client.editorPresetPayload({ kind: 'shared', provider: 'p', model: 'm' })
    assert.equal(shared.provider, '')
    assert.equal(shared.model, 'm')
    assert.equal(client.editorSchedulePayload({ ...state, windows: [{ start: '01:00', end: '01:00' }] }).valid, false)
    assert.equal(client.editorSchedulePayload({ ...state, holidaysText: 'nope' }).error, 'editorErrorHolidays')
  })

  it('seeds editor state from exact windows or legacy single windows', () => {
    assert.deepEqual(client.editorStateFrom({
      active: true,
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    }), {
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    })
    assert.deepEqual(client.editorStateFrom({ active: true, peakStart: '22:00', peakEnd: '06:00' }), {
      windows: [{ start: '22:00', end: '06:00' }],
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      holidays: [],
    })
    assert.deepEqual(client.editorStateFrom(undefined), {
      windows: [{ start: '09:00', end: '17:00' }],
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      holidays: [],
    })
  })
})

describe('peak-hours dropdown panel', () => {
  function makeSnapshot(overrides = {}) {
    return {
      status: 'ready',
      enabled: true,
      held: 2,
      pendingResumes: 1,
      utcTime: '10:00',
      nextChange: '2026-01-01T17:00:00.000Z',
      rules: [
        { provider: 'claude', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' },
      ],
      error: '',
      errorKind: null,
      busy: false,
      ...overrides,
    }
  }

  function makeStore(calls = { toggle: 0, refresh: 0, save: 0 }) {
    return {
      calls,
      snapshot: () => makeSnapshot(),
      subscribe: () => () => {},
      refresh: async () => { calls.refresh += 1 },
      toggle: async () => { calls.toggle += 1 },
      saveSchedule: async () => { calls.save += 1; return { ok: true, error: '' } },
    }
  }

  it('renders the anchored dialog, global switch, close control, and saved providers', () => {
    const calls = { toggle: 0, refresh: 0, save: 0 }
    const store = makeStore(calls)
    const snapshot = makeSnapshot()
    const panelRef = { current: null }
    let closed = 0
    const node = client.PeakHoursPanel({
      t: keyT,
      store,
      remote: makeCatalog([]),
      snapshot,
      position: { left: 20, bottom: 60, width: 360, maxHeight: 520 },
      panelRef,
      onClose: () => { closed += 1 },
    })
    assert.equal(node.type, 'div')
    assert.equal(node.props.id, 'peak-hours-panel')
    assert.equal(node.props.role, 'dialog')
    assert.equal(node.props['aria-modal'], 'false')
    assert.equal(node.props['aria-label'], 'panelTitle')
    assert.equal(node.props.ref, panelRef)
    assert.equal(node.props.className, 'ph-panel')
    assert.equal(node.props.style.position, 'fixed')
    assert.equal(node.props.style.left, 20)
    assert.equal(node.props.style.bottom, 60)
    assert.equal(node.props.style.width, 360)
    assert.equal(node.props.style.maxHeight, 520)
    assert.equal(node.props.style.zIndex, 1000)

    const text = textOf(node)
    assert.match(text, /panelTitle/)
    assert.match(text, /panelSubtitle/)
    assert.match(text, /panelNow 10:00/)
    assert.match(text, /buttonNextChange 17:00/)
    assert.match(text, /globalToggleLabel/)
    assert.match(text, /globalToggleHint/)
    const listElement = findOne(node, (entry) => entry.type === client.ScheduleList)
    assert.ok(listElement)
    assert.equal(listElement.props.disabled, false)
    const listText = textOf(client.ScheduleList(listElement.props))
    assert.match(listText, /panelHint/)
    assert.match(listText, /providersHeading/)
    assert.match(listText, /claude/)
    assert.match(listText, /09:00–17:00 UTC/)
    assert.match(listText, /providersLoading/)

    const switchButton = findOne(node, (entry) => entry.type === 'button' && entry.props && entry.props.role === 'switch')
    assert.ok(switchButton)
    assert.equal(switchButton.props['aria-checked'], true)
    assert.equal(switchButton.props.disabled, false)
    switchButton.props.onClick()
    assert.equal(calls.toggle, 1)
    assert.equal(calls.refresh, 0)

    const closeButton = findOne(node, (entry) => entry.type === 'button' && entry.props && entry.props['aria-label'] === 'panelClose')
    assert.ok(closeButton)
    closeButton.props.onClick()
    assert.equal(closed, 1)
  })

  it('shows toggle error feedback with a retry action and reflects a disabled schedule state', () => {
    const calls = { toggle: 0, refresh: 0, save: 0 }
    const store = makeStore(calls)
    const node = client.PeakHoursPanel({
      t: keyT,
      store,
      remote: makeCatalog([]),
      snapshot: makeSnapshot({ error: 'offline', errorKind: 'toggle' }),
      panelRef: { current: null },
      onClose: () => {},
    })
    const text = textOf(node)
    assert.match(text, /buttonToggleError/)
    assert.match(text, /offline\./)
    const alert = findOne(node, (entry) => entry.props && entry.props.role === 'alert')
    assert.ok(alert)
    assert.equal(alert.type, 'p')
    const retryButton = findOne(node, (entry) => entry.type === 'button' && textOf(entry) === 'retry')
    assert.ok(retryButton)
    retryButton.props.onClick()
    assert.equal(calls.refresh, 1)

    const failedNode = client.PeakHoursPanel({
      t: keyT,
      store,
      remote: makeCatalog([]),
      snapshot: makeSnapshot({ status: 'error', error: '', enabled: false, rules: [] }),
      panelRef: { current: null },
      onClose: () => {},
    })
    const failedText = textOf(failedNode)
    assert.match(failedText, /buttonError/)
    const failedSwitch = findOne(failedNode, (entry) => entry.type === 'button' && entry.props && entry.props.role === 'switch')
    assert.equal(failedSwitch.props.disabled, true)
    assert.equal(failedSwitch.props['aria-checked'], false)
  })

  it('locks controls while busy and uses safe default geometry when no anchor is supplied', () => {
    const calls = { toggle: 0, refresh: 0, save: 0 }
    const store = makeStore(calls)
    const node = client.PeakHoursPanel({
      t: keyT,
      store,
      remote: makeCatalog([]),
      snapshot: makeSnapshot({ busy: true, rules: [{ provider: 'claude', model: null, active: true, peakStart: '09:00', peakEnd: '17:00' }] }),
      panelRef: { current: null },
      onClose: () => {},
    })
    const switchButton = findOne(node, (entry) => entry.type === 'button' && entry.props && entry.props.role === 'switch')
    assert.equal(switchButton.props.disabled, true)
    const listElement = findOne(node, (entry) => entry.type === client.ScheduleList)
    assert.ok(listElement)
    assert.equal(listElement.props.disabled, true)
    const listNode = client.ScheduleList(listElement.props)
    const chip = findOne(listNode, (entry) => entry.type === 'button' && entry.props && entry.props['data-ph-schedule'] === 'provider')
    assert.ok(chip)
    assert.equal(chip.props.disabled, true)
    assert.equal(node.props.style.left, 12)
    assert.equal(node.props.style.bottom, 12)
    assert.equal(node.props.style.width, 360)
  })

  it('clamps dropdown geometry to the viewport and anchors beside a collapsed rail button', () => {
    const wideTrigger = { getBoundingClientRect: () => ({ left: 100, right: 250, top: 700, width: 150, height: 42 }) }
    assert.deepEqual(client.panelGeometry(wideTrigger, 1280, 800), {
      left: 100,
      bottom: 108,
      width: 360,
      maxHeight: 640,
    })
    const railTrigger = { getBoundingClientRect: () => ({ left: 4, right: 40, top: 760, width: 36, height: 36 }) }
    assert.deepEqual(client.panelGeometry(railTrigger, 1280, 800), {
      left: 48,
      bottom: 48,
      width: 360,
      maxHeight: 640,
    })
    const rightEdge = { getBoundingClientRect: () => ({ left: 300, right: 400, top: 300, width: 100, height: 32 }) }
    assert.equal(client.panelGeometry(rightEdge, 400, 600).left, 28)
    assert.equal(client.panelGeometry(rightEdge, 400, 600).width, 360)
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
