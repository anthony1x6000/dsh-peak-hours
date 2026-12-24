import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply } from '../index.js'
import { createPeakPolicy, POLICY_ID } from '../lib/recovery.js'
import { normalizeRules } from '../lib/schedule.js'
import { createClock, flush, makeLogger, makeRequest, makeResponse } from './helpers.mjs'

const at = (iso) => Date.parse(iso)
const rule = { provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00' }

function makePolicy({ enabled = true, rules = [rule], time = at('2026-01-01T10:00:00Z') } = {}) {
  const state = {
    enabled,
    rules: normalizeRules(rules),
    time,
  }
  const policy = createPeakPolicy({
    enabled: () => state.enabled,
    rules: () => state.rules,
    now: () => state.time,
  })
  return { policy, state }
}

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

function makeRecoveryService({ pending = 0 } = {}) {
  const policies = new Map()
  let processCalls = 0
  let pendingCount = pending
  return {
    policies,
    processCalls: () => processCalls,
    setPendingCount(value) {
      pendingCount = value
    },
    registerPolicy(id, decide) {
      if (policies.has(id)) throw new Error(`duplicate policy ${id}`)
      policies.set(id, decide)
      return () => {
        if (policies.get(id) === decide) policies.delete(id)
      }
    },
    async processPending() {
      processCalls += 1
    },
    pendingCount(id) {
      assert.equal(id, POLICY_ID)
      return pendingCount
    },
  }
}

function makeHost({ continueRecovery } = {}) {
  const logs = makeLogger()
  const handlers = new Map()
  const routes = []
  const cleanups = []
  const services = {}
  if (continueRecovery !== undefined) services.continueRecovery = continueRecovery
  const addEffect = (factory) => {
    const dispose = runEffect(factory)
    if (typeof dispose === 'function') cleanups.push(dispose)
    return dispose
  }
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
    effect: addEffect,
    inject(deps, callback) {
      if (deps.includes('webServer')) {
        callback({
          webServer: {
            register(route) {
              routes.push(route)
              return () => {}
            },
          },
          effect: addEffect,
        })
      }
      if (deps.includes('continueRecovery') && services.continueRecovery !== undefined) {
        callback({
          continueRecovery: services.continueRecovery,
          effect: addEffect,
        })
      }
    },
    dispose() {
      for (const dispose of cleanups.splice(0).reverse()) dispose()
    },
  }
  return { ctx, routes, logs }
}

describe('peak-hours recovery policy', () => {
  it('defers a matching route during peak and resumes it off-peak', () => {
    const { policy, state } = makePolicy()
    const candidate = { id: 's1', route: { provider: 'p', model: 'm' } }
    assert.equal(policy.decide(candidate), 'defer')
    assert.equal(policy.deferredCount(), 1)
    state.time = at('2026-01-01T18:00:00Z')
    assert.equal(policy.decide(candidate), 'resume')
    assert.equal(policy.deferredCount(), 0)
  })

  it('leaves unmatched routes to the default scan and uses the most specific rule', () => {
    const { policy, state } = makePolicy({
      rules: [
        { provider: 'p', peakStart: '09:00', peakEnd: '17:00' },
        { provider: 'p', model: 'm', peakStart: '22:00', peakEnd: '06:00' },
      ],
    })
    assert.equal(policy.decide({ id: 'unmatched', route: { provider: 'q', model: 'z' } }), undefined)
    assert.equal(policy.decide({ id: 'no-route' }), undefined)
    // The provider+model rule is off-peak at 10:00, so it wins over the
    // provider-only peak rule.
    assert.equal(policy.decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'resume')
    state.time = at('2026-01-01T23:00:00Z')
    assert.equal(policy.decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'defer')
  })

  it('drops only sessions it previously deferred when disabled', () => {
    const { policy, state } = makePolicy()
    const deferred = { id: 's1', route: { provider: 'p', model: 'm' } }
    assert.equal(policy.decide(deferred), 'defer')
    state.enabled = false
    assert.equal(policy.decide(deferred), 'drop')
    assert.equal(policy.deferredCount(), 0)
    assert.equal(policy.decide({ id: 's2', route: { provider: 'p', model: 'm' } }), undefined)
  })

  it('drops previously deferred sessions when their rule is removed', () => {
    const { policy, state } = makePolicy()
    const candidate = { id: 's1', route: { provider: 'p', model: 'm' } }
    assert.equal(policy.decide(candidate), 'defer')
    state.rules = []
    assert.equal(policy.decide(candidate), 'drop')
    assert.equal(policy.deferredCount(), 0)
    assert.equal(policy.decide({ id: 's2', route: { provider: 'p', model: 'm' } }), undefined)
  })

  it('clears its deferred set on dispose', () => {
    const { policy } = makePolicy()
    assert.equal(policy.decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'defer')
    assert.equal(policy.deferredCount(), 1)
    policy.dispose()
    assert.equal(policy.deferredCount(), 0)
  })
})

describe('peak-hours continueRecovery integration', () => {
  it('registers a peak-hours policy and reports pending sessions in status', async (t) => {
    const clock = createClock(at('2026-01-01T10:00:00Z'))
    const service = makeRecoveryService({ pending: 3 })
    const host = makeHost({ continueRecovery: service })
    t.after(() => host.ctx.dispose())
    apply(host.ctx, { enabled: true, rules: [rule] }, { now: clock.now, timers: clock.timers })

    assert.deepEqual([...service.policies.keys()], [POLICY_ID])
    const statusResponse = makeResponse()
    await host.routes[0].handler(makeRequest('GET'), statusResponse)
    assert.equal(JSON.parse(statusResponse.body).pendingResumes, 3)

    service.setPendingCount(1)
    const nextStatus = makeResponse()
    await host.routes[0].handler(makeRequest('GET'), nextStatus)
    assert.equal(JSON.parse(nextStatus.body).pendingResumes, 1)

    host.ctx.dispose()
    assert.equal(service.policies.size, 0)
    assert.equal(clock.pending().length, 0)
  })

  it('asks continueRecovery to process pending sessions at peak boundaries and rule updates', async (t) => {
    const clock = createClock(at('2026-01-01T10:00:00Z'))
    const service = makeRecoveryService()
    const host = makeHost({ continueRecovery: service })
    const config = { enabled: true, rules: [rule] }
    t.after(() => host.ctx.dispose())
    apply(host.ctx, config, { now: clock.now, timers: clock.timers })

    const decide = service.policies.get(POLICY_ID)
    assert.equal(typeof decide, 'function')
    assert.equal(decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'defer')

    config.rules = []
    host.ctx.emit('loader/volatile-update', [['rules']])
    await flush()
    assert.equal(service.processCalls(), 1)
    assert.equal(decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'drop')

    config.rules = [rule]
    host.ctx.emit('loader/volatile-update', [['rules']])
    await flush()
    assert.equal(service.processCalls(), 2)
    assert.equal(decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'defer')

    clock.advanceTo(at('2026-01-01T17:00:00Z'))
    await flush()
    assert.equal(service.processCalls(), 3)
    assert.equal(decide({ id: 's1', route: { provider: 'p', model: 'm' } }), 'resume')
  })

  it('mounts without continueRecovery and reports zero pending resumes', async (t) => {
    const clock = createClock(at('2026-01-01T10:00:00Z'))
    const host = makeHost()
    t.after(() => host.ctx.dispose())
    apply(host.ctx, { enabled: true, rules: [rule] }, { now: clock.now, timers: clock.timers })
    const statusResponse = makeResponse()
    await host.routes[0].handler(makeRequest('GET'), statusResponse)
    assert.equal(JSON.parse(statusResponse.body).pendingResumes, 0)
  })
})
