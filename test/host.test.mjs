import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply, Config, name, ROW_ID } from '../index.js'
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
    assert.equal(host.routes.length, 2)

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
})
