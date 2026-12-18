import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply, Config, name, ROW_ID } from '../index.js'
import { DEEPSEEK_PRESET } from '../lib/presets.js'
import { createClock, flush, makeLogger, makeRequest, makeResponse } from './helpers.mjs'

const at = (iso) => Date.parse(iso)

function runEffect(factory) {
  const result = factory()
  if (typeof result === 'function') return result
  if (result !== null && typeof result === 'object' && typeof result[Symbol.iterator] === 'function') {
    const disposers = []
    for (const value of result) {
      if (typeof value === 'function') disposers.push(value)
    }
    return () => {
      for (const dispose of disposers.reverse()) dispose()
    }
  }
  return undefined
}

function makeCtx({ settings, configEditor, entryId = ROW_ID } = {}) {
  const logs = makeLogger()
  const handlers = new Map()
  const routes = []
  const cleanups = []
  const services = { settings, configEditor }
  const ctx = {
    logger: logs,
    on(type, fn) {
      const list = handlers.get(type) ?? []
      list.push(fn)
      handlers.set(type, list)
      return () => {
        const current = handlers.get(type) ?? []
        handlers.set(type, current.filter((entry) => entry !== fn))
      }
    },
    emit(type, ...args) {
      for (const fn of [...(handlers.get(type) ?? [])]) fn(...args)
    },
    get(name) {
      return services[name]
    },
    effect(factory) {
      const dispose = runEffect(factory)
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
    inject(deps, callback) {
      if (!deps.includes('webServer')) return
      callback({
        webServer: {
          register(route) {
            routes.push(route)
            return () => {}
          },
        },
        effect(factory) {
          const dispose = runEffect(factory)
          if (typeof dispose === 'function') cleanups.push(dispose)
          return dispose
        },
      })
    },
    fiber: { entry: { options: { id: entryId } } },
    dispose() {
      for (const dispose of cleanups.reverse()) dispose()
    },
  }
  return { ctx, handlers, routes, logs }
}

const rule = { provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00' }

function iterableOf(value) {
  return {
    [Symbol.asyncIterator]() {
      let sent = false
      return {
        async next() {
          if (sent) return { done: true, value: undefined }
          sent = true
          return { done: false, value }
        },
      }
    },
  }
}

describe('host metadata', () => {
  it('exports its Cordis name, row id, and config schema', () => {
    assert.equal(name, 'peak-hours')
    assert.equal(ROW_ID, 'peak-hours')
    assert.ok(Config !== undefined)
  })

  it('rejects an invalid initial rules table', () => {
    const host = makeCtx()
    assert.throws(
      () => apply(host.ctx, { enabled: true, rules: [{ provider: 'p', peakStart: '09:00' }] }, {
        startupDelayMs: 60_000,
      }),
      /peak-hours/,
    )
  })
})

describe('llm/stream gate wiring', () => {
  it('holds a matching peak call until off-peak and then calls next exactly once', async (t) => {
    const clock = createClock(at('2026-01-01T10:00:00Z'))
    const host = makeCtx()
    const config = { enabled: true, rules: [rule] }
    apply(host.ctx, config, { now: clock.now, timers: clock.timers, startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const listener = host.handlers.get('llm/stream')[0]
    let nextCalls = 0
    const next = () => {
      nextCalls += 1
      return iterableOf({ type: 'chunk' })
    }
    const stream = listener({ provider: 'p', model: 'm' }, next)
    assert.equal(nextCalls, 0)
    const iterator = stream[Symbol.asyncIterator]()
    const pending = iterator.next()
    await flush()
    assert.equal(nextCalls, 0)
    clock.advanceTo(at('2026-01-01T17:00:00Z'))
    const first = await pending
    assert.deepEqual(first, { done: false, value: { type: 'chunk' } })
    assert.equal(nextCalls, 1)
    const done = await iterator.next()
    assert.deepEqual(done, { done: true, value: undefined })
    assert.equal(nextCalls, 1)
  })

  it('passes unmatched routes straight to next without wrapping', () => {
    const host = makeCtx()
    const config = { enabled: true, rules: [rule] }
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    const listener = host.handlers.get('llm/stream')[0]
    const nextValue = iterableOf({ type: 'chunk' })
    const returned = listener({ provider: 'p', model: 'other' }, () => nextValue)
    assert.equal(returned, nextValue)
    host.ctx.dispose()
  })

  it('passes matching routes straight through while disabled', () => {
    const host = makeCtx()
    const config = { enabled: false, rules: [rule] }
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    const listener = host.handlers.get('llm/stream')[0]
    const nextValue = iterableOf({ type: 'chunk' })
    assert.equal(listener({ provider: 'p', model: 'm' }, () => nextValue), nextValue)
    host.ctx.dispose()
  })

  it('rejects the held call when its abort signal fires', async (t) => {
    const host = makeCtx()
    const config = { enabled: true, rules: [rule] }
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const listener = host.handlers.get('llm/stream')[0]
    const controller = new AbortController()
    const stream = listener({ provider: 'p', model: 'm', signal: controller.signal }, () => iterableOf({}))
    const pending = stream[Symbol.asyncIterator]().next()
    await flush()
    controller.abort(new Error('stop now'))
    await assert.rejects(pending, /stop now/)
  })

  it('releases held calls when the enabled field changes through a volatile update', async (t) => {
    const host = makeCtx()
    const config = { enabled: true, rules: [rule] }
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const listener = host.handlers.get('llm/stream')[0]
    let nextCalls = 0
    const stream = listener({ provider: 'p', model: 'm' }, () => {
      nextCalls += 1
      return iterableOf({})
    })
    const pending = stream[Symbol.asyncIterator]().next()
    await flush()
    config.enabled = false
    host.ctx.emit('loader/volatile-update', [['enabled']])
    await pending
    assert.equal(nextCalls, 1)
  })

  it('releases held calls when the rule table changes, and ignores an invalid update', async (t) => {
    const host = makeCtx()
    const config = { enabled: true, rules: [rule] }
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const listener = host.handlers.get('llm/stream')[0]
    let nextCalls = 0
    const stream = listener({ provider: 'p', model: 'm' }, () => {
      nextCalls += 1
      return iterableOf({})
    })
    const pending = stream[Symbol.asyncIterator]().next()
    await flush()

    config.rules = [{ provider: 'p', peakStart: '09:00' }]
    host.ctx.emit('loader/volatile-update', [['rules']])
    await pending
    assert.equal(nextCalls, 1)
    assert.match(host.logs.messages.map((entry) => entry[1]).join('\n'), /rules ignored/)

    config.rules = [rule]
    host.ctx.emit('loader/volatile-update', [['rules']])
    config.rules = []
    host.ctx.emit('loader/volatile-update', [['rules']])
    const nextValue = iterableOf({})
    assert.equal(listener({ provider: 'p', model: 'm' }, () => nextValue), nextValue)
  })
})

describe('host routes', () => {
  it('serves status and persists a toggle through the settings service', async (t) => {
    const updates = []
    const config = { enabled: true, rules: [rule] }
    const settings = {
      async update(ns, patch) {
        updates.push([ns, patch])
        Object.assign(config, patch)
      },
    }
    const host = makeCtx({ settings, entryId: 'peak-hours' })
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    assert.equal(host.routes.length, 3)

    const [statusRoute, toggleRoute] = host.routes
    const statusResponse = makeResponse()
    await statusRoute.handler(makeRequest('GET'), statusResponse)
    const statusBody = JSON.parse(statusResponse.body)
    assert.equal(statusBody.ok, true)
    assert.equal(statusBody.enabled, true)
    assert.equal(statusBody.utcTime, '10:00')
    assert.equal(statusBody.rules[0].peakStart, '09:00')

    const toggleResponse = makeResponse()
    await toggleRoute.handler(makeRequest('POST', {}, '{}'), toggleResponse)
    const toggleBody = JSON.parse(toggleResponse.body)
    assert.equal(toggleResponse.status, 200)
    assert.equal(toggleBody.ok, true)
    assert.equal(toggleBody.enabled, false)
    assert.deepEqual(updates, [['peak-hours', { enabled: false }]])
    assert.equal(config.enabled, false)
  })

  it('falls back to the config editor when the settings service is absent', async (t) => {
    const edits = []
    const config = { enabled: true, rules: [rule] }
    const entry = { options: { id: 'peak-hours' } }
    const configEditor = {
      async edit(target, change) {
        const next = change({ ...config })
        edits.push([target, next])
        Object.assign(config, next)
      },
    }
    const host = makeCtx({ configEditor })
    host.ctx.fiber.entry = entry
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const toggleRoute = host.routes[1]
    const response = makeResponse()
    await toggleRoute.handler(makeRequest('POST', {}, '{}'), response)
    assert.equal(JSON.parse(response.body).enabled, false)
    assert.equal(edits.length, 1)
    assert.equal(edits[0][0], entry)
  })

  it('returns a 500 JSON error when the toggle cannot be saved', async (t) => {
    const config = { enabled: true, rules: [rule] }
    const host = makeCtx()
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const response = makeResponse()
    await host.routes[1].handler(makeRequest('POST', {}, '{}'), response)
    assert.equal(response.status, 500)
    assert.match(JSON.parse(response.body).error, /persist the toggle/)
  })

  it('upserts provider and model schedules while preserving other rules', async (t) => {
    const updates = []
    const config = {
      enabled: true,
      rules: [
        {
          provider: 'other',
          model: 'm',
          peakStart: '08:00',
          peakEnd: '09:00',
          offPeakStart: '09:00',
          offPeakEnd: '08:00',
        },
        { provider: 'p', peakStart: '10:00', peakEnd: '11:00' },
      ],
    }
    const settings = {
      async update(ns, patch) {
        updates.push([ns, patch])
        Object.assign(config, patch)
      },
    }
    const host = makeCtx({ settings, entryId: 'peak-hours' })
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const scheduleRoute = host.routes[2]

    const providerResponse = makeResponse()
    await scheduleRoute.handler(makeRequest('POST', {}, JSON.stringify({
      action: 'set',
      provider: 'p',
      model: '',
      peakStart: '09:00',
      peakEnd: '17:00',
    })), providerResponse)
    assert.equal(providerResponse.status, 200)
    const providerBody = JSON.parse(providerResponse.body)
    assert.equal(providerBody.ok, true)
    assert.equal(providerBody.enabled, true)
    assert.deepEqual(providerBody.rules.map((item) => [item.provider, item.model, item.peakStart, item.peakEnd]), [
      ['other', 'm', '08:00', '09:00'],
      ['p', null, '09:00', '17:00'],
    ])
    assert.deepEqual(updates[0][0], 'peak-hours')
    assert.deepEqual(updates[0][1], {
      rules: [
        {
          provider: 'other',
          model: 'm',
          peakStart: '08:00',
          peakEnd: '09:00',
          offPeakStart: '09:00',
          offPeakEnd: '08:00',
        },
        { provider: 'p', peakStart: '09:00', peakEnd: '17:00' },
      ],
    })

    const modelResponse = makeResponse()
    await scheduleRoute.handler(makeRequest('POST', {}, JSON.stringify({
      action: 'set',
      provider: 'p',
      model: 'claude-opus',
      peakStart: '22:00',
      peakEnd: '06:00',
    })), modelResponse)
    assert.equal(modelResponse.status, 200)
    const modelBody = JSON.parse(modelResponse.body)
    const override = modelBody.rules.find((item) => item.provider === 'p' && item.model === 'claude-opus')
    assert.equal(override.peakStart, '22:00')
    assert.equal(override.peakEnd, '06:00')
    assert.equal(override.offPeakStart, '06:00')
    assert.equal(override.offPeakEnd, '22:00')
    assert.equal(modelBody.rules.filter((item) => item.provider === 'p' && item.model === null).length, 1)
  })

  it('removes only the exact provider or model selector', async (t) => {
    const updates = []
    const config = {
      enabled: true,
      rules: [
        { provider: 'p', peakStart: '09:00', peakEnd: '17:00' },
        { provider: 'p', model: 'm', peakStart: '22:00', peakEnd: '06:00' },
        { provider: 'q', peakStart: '09:00', peakEnd: '17:00' },
      ],
    }
    const settings = {
      async update(ns, patch) {
        updates.push([ns, patch])
        Object.assign(config, patch)
      },
    }
    const host = makeCtx({ settings })
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const response = makeResponse()
    await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify({
      action: 'remove',
      provider: 'p',
      model: 'm',
    })), response)
    assert.equal(response.status, 200)
    const body = JSON.parse(response.body)
    assert.deepEqual(body.rules.map((item) => [item.provider, item.model]), [
      ['p', null],
      ['q', null],
    ])
    assert.equal(updates.length, 1)
  })

  it('rejects invalid schedules with 400 and does not persist them', async (t) => {
    const updates = []
    const config = { enabled: true, rules: [{ provider: 'p', peakStart: '09:00', peakEnd: '17:00' }] }
    const settings = {
      async update(ns, patch) {
        updates.push([ns, patch])
        Object.assign(config, patch)
      },
    }
    const host = makeCtx({ settings })
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    for (const [payload, pattern] of [
      [{ action: 'set', provider: 'p', peakStart: '09:00', peakEnd: '09:00' }, /must differ/],
      [{ action: 'set', provider: 'p', peakStart: '09:00' }, /must be set together/],
      [{ action: 'set', provider: '', model: '', peakStart: '09:00', peakEnd: '17:00' }, /provider or model/],
      [{ action: 'bogus', provider: 'p' }, /action/],
    ]) {
      const response = makeResponse()
      await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify(payload)), response)
      assert.equal(response.status, 400, JSON.stringify(payload))
      assert.match(JSON.parse(response.body).error, pattern)
    }
    assert.equal(updates.length, 0)
  })

  it('falls back to the config editor for schedule updates and reports missing persistence', async (t) => {
    const config = { enabled: true, rules: [{ provider: 'p', peakStart: '09:00', peakEnd: '17:00' }] }
    const edits = []
    const entry = { options: { id: 'peak-hours' } }
    const configEditor = {
      async edit(target, change) {
        const next = change({ ...config })
        edits.push([target, next])
        Object.assign(config, next)
      },
    }
    const host = makeCtx({ configEditor })
    host.ctx.fiber.entry = entry
    apply(host.ctx, config, { now: () => at('2026-01-01T10:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())

    const okResponse = makeResponse()
    await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify({
      action: 'set',
      provider: 'p',
      peakStart: '08:00',
      peakEnd: '16:00',
    })), okResponse)
    assert.equal(okResponse.status, 200)
    assert.equal(edits.length, 1)
    assert.equal(edits[0][0], entry)
    assert.equal(JSON.parse(okResponse.body).rules[0].peakStart, '08:00')

    const failingHost = makeCtx({ entryId: 'peak-hours' })
    apply(failingHost.ctx, {
      enabled: true,
      rules: [{ provider: 'p', peakStart: '09:00', peakEnd: '17:00' }],
    }, {
      now: () => at('2026-01-01T10:00:00Z'),
      startupDelayMs: 60_000,
    })
    t.after(() => failingHost.ctx.dispose())
    const failed = makeResponse()
    await failingHost.routes[2].handler(makeRequest('POST', {}, JSON.stringify({
      action: 'remove',
      provider: 'p',
    })), failed)
    assert.equal(failed.status, 500)
    assert.match(JSON.parse(failed.body).error, /persist schedule/)
  })

  it('validates the preset and extended rule fields in the config schema', () => {
    const read = (value) => (value && typeof value.get === 'function' ? value.get() : value)
    const parsed = Config({ enabled: true, rules: [] })
    assert.deepEqual(read(parsed.rules), [])
    const extended = read(Config({ enabled: true, rules: [{
      provider: 'p',
      windows: [{ start: '01:00', end: '04:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    }] }).rules)
    assert.deepEqual(extended[0].windows, [{ start: '01:00', end: '04:00' }])
    assert.deepEqual(extended[0].weekdays, [1, 2, 3, 4, 5])
    assert.deepEqual(extended[0].holidays, ['2026-01-01'])
  })

  it('stores multi-window, weekday, and holiday schedules through the schedule route', async (t) => {
    const updates = []
    const config = {
      enabled: true,
      rules: [{ provider: 'other', peakStart: '08:00', peakEnd: '09:00' }],
    }
    const settings = {
      async update(ns, patch) {
        updates.push([ns, patch])
        Object.assign(config, patch)
      },
    }
    const host = makeCtx({ settings })
    apply(host.ctx, config, { now: () => at('2026-01-05T02:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const response = makeResponse()
    await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify({
      action: 'set',
      provider: 'p',
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    })), response)
    assert.equal(response.status, 200)
    const body = JSON.parse(response.body)
    assert.deepEqual(body.rules.map((item) => item.provider), ['other', 'p'])
    const stored = updates[0][1].rules.find((item) => item.provider === 'p')
    assert.deepEqual(stored, {
      provider: 'p',
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    })
    assert.ok(body.nextChange)
  })

  it('applies the DeepSeek preset to the selected target and supports removing it', async (t) => {
    const updates = []
    const config = { enabled: true, rules: [] }
    const settings = {
      async update(ns, patch) {
        updates.push([ns, patch])
        Object.assign(config, patch)
      },
    }
    const host = makeCtx({ settings })
    apply(host.ctx, config, { now: () => at('2026-01-05T02:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    const presetResponse = makeResponse()
    await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify({
      action: 'set',
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      preset: 'deepseek',
    })), presetResponse)
    assert.equal(presetResponse.status, 200)
    const body = JSON.parse(presetResponse.body)
    assert.equal(body.rules.length, 1)
    assert.deepEqual(body.rules[0].windows, DEEPSEEK_PRESET.windows)
    assert.deepEqual(body.rules[0].weekdays, DEEPSEEK_PRESET.weekdays)
    assert.deepEqual(body.rules[0].holidays, DEEPSEEK_PRESET.holidays)
    assert.deepEqual(updates[0][1].rules[0].windows, DEEPSEEK_PRESET.windows)
    assert.deepEqual(updates[0][1].rules[0].weekdays, DEEPSEEK_PRESET.weekdays)
    assert.deepEqual(updates[0][1].rules[0].holidays, DEEPSEEK_PRESET.holidays)
    assert.equal(updates[0][1].rules[0].peakStart, undefined)

    const removeResponse = makeResponse()
    await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify({
      action: 'remove',
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
    })), removeResponse)
    assert.equal(removeResponse.status, 200)
    assert.deepEqual(JSON.parse(removeResponse.body).rules, [])
  })

  it('rejects unknown presets, bad masks, and malformed windows with 400 without persisting', async (t) => {
    const updates = []
    const config = { enabled: true, rules: [] }
    const host = makeCtx({
      settings: {
        async update(ns, patch) {
          updates.push([ns, patch])
          Object.assign(config, patch)
        },
      },
    })
    apply(host.ctx, config, { now: () => at('2026-01-05T02:00:00Z'), startupDelayMs: 60_000 })
    t.after(() => host.ctx.dispose())
    for (const [payload, pattern] of [
      [{ action: 'set', provider: 'p', preset: 'nope' }, /preset/],
      [{ action: 'set', provider: 'p', windows: [{ start: '01:00', end: '01:00' }] }, /must differ/],
      [{ action: 'set', provider: 'p', windows: [{ start: '01:00', end: '04:00' }], weekdays: [0] }, /weekdays/],
      [{ action: 'set', provider: 'p', windows: [{ start: '01:00', end: '04:00' }], holidays: ['2026-02-30'] }, /holidays/],
      [{ action: 'set', provider: 'p' }, /required/],
    ]) {
      const response = makeResponse()
      await host.routes[2].handler(makeRequest('POST', {}, JSON.stringify(payload)), response)
      assert.equal(response.status, 400, JSON.stringify(payload))
      assert.match(JSON.parse(response.body).error, pattern)
    }
    assert.equal(updates.length, 0)
  })
})
