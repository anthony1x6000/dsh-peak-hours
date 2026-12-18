import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PeakGate } from '../lib/gate.js'
import { normalizeRules } from '../lib/schedule.js'
import { createClock, flush, makeLogger } from './helpers.mjs'

const at = (iso) => Date.parse(iso)
const route = { provider: 'p', model: 'm' }
const peakRule = normalizeRules([{ provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00' }])

function setup({ now = at('2026-01-01T10:00:00Z'), rules = peakRule, enabled = true, log } = {}) {
  const clock = createClock(now)
  const state = { enabled, rules }
  const gate = new PeakGate({
    enabled: () => state.enabled,
    rules: () => state.rules,
    now: clock.now,
    timers: clock.timers,
    log,
  })
  return { clock, state, gate }
}

function track(promise) {
  const result = { settled: false, value: undefined, error: undefined }
  promise.then(
    (value) => { result.settled = true; result.value = value },
    (error) => { result.settled = true; result.error = error },
  )
  return result
}

describe('PeakGate', () => {
  it('holds matching peak calls and releases them at the boundary', async () => {
    const { clock, gate } = setup({ log: makeLogger() })
    assert.equal(gate.shouldHold(route), true)
    assert.equal(gate.shouldHold({ provider: 'p', model: 'other' }), false)
    const wait = track(gate.wait(route))
    await flush()
    assert.equal(wait.settled, false)
    assert.equal(gate.heldCount(), 1)
    clock.advanceTo(at('2026-01-01T17:00:00Z'))
    await flush()
    assert.equal(wait.settled, true)
    assert.equal(wait.error, undefined)
    assert.equal(gate.heldCount(), 0)
  })

  it('shares one boundary timer across waiters and schedules the earliest boundary', async () => {
    const { clock, gate } = setup()
    assert.equal(clock.pending().length, 1)
    assert.equal(clock.pending()[0].at, at('2026-01-01T17:00:00Z'))
    const first = track(gate.wait(route))
    const second = track(gate.wait(route))
    await flush()
    assert.equal(gate.heldCount(), 2)
    assert.equal(clock.pending().length, 1)
    clock.advanceTo(at('2026-01-01T17:00:00Z'))
    await flush()
    assert.equal(first.settled, true)
    assert.equal(second.settled, true)
    assert.equal(gate.heldCount(), 0)
  })

  it('returns immediately when the companion is off-peak, disabled, or unmatched', async () => {
    const { clock, state, gate } = setup({ now: at('2026-01-01T18:00:00Z') })
    assert.equal(gate.shouldHold(route), false)
    await gate.wait(route)
    assert.equal(gate.heldCount(), 0)
    state.enabled = false
    clock.advanceTo(at('2026-01-01T10:00:00Z'))
    assert.equal(gate.shouldHold(route), false)
    await gate.wait(route)
    assert.equal(gate.heldCount(), 0)
  })

  it('releases waiters when the plugin is disabled and reschedules', async () => {
    const { clock, state, gate } = setup()
    const wait = track(gate.wait(route))
    await flush()
    state.enabled = false
    gate.refresh()
    await flush()
    assert.equal(wait.settled, true)
    assert.equal(gate.heldCount(), 0)
    assert.equal(clock.pending().length, 0)
  })

  it('releases waiters when the matching rule is removed', async () => {
    const { state, gate } = setup()
    const wait = track(gate.wait(route))
    await flush()
    state.rules = []
    gate.refresh()
    await flush()
    assert.equal(wait.settled, true)
    assert.equal(gate.heldCount(), 0)
  })

  it('keeps waiting when the rule changes but still covers the route, then uses the new boundary', async () => {
    const { clock, state, gate } = setup()
    const wait = track(gate.wait(route))
    await flush()
    state.rules = normalizeRules([{ provider: 'p', model: 'm', peakStart: '08:00', peakEnd: '12:00' }])
    gate.refresh()
    await flush()
    assert.equal(wait.settled, false)
    assert.equal(clock.pending()[0].at, at('2026-01-01T12:00:00Z'))
    clock.advanceTo(at('2026-01-01T12:00:00Z'))
    await flush()
    assert.equal(wait.settled, true)
  })

  it('rejects a waiting call with the signal reason on abort', async () => {
    const { gate } = setup()
    const controller = new AbortController()
    const wait = track(gate.wait(route, controller.signal))
    await flush()
    assert.equal(gate.heldCount(), 1)
    controller.abort(new Error('stopped'))
    await flush()
    assert.equal(wait.settled, true)
    assert.match(wait.error.message, /stopped/)
    assert.equal(gate.heldCount(), 0)
  })

  it('rejects immediately for an already-aborted signal', async () => {
    const { gate } = setup()
    const controller = new AbortController()
    controller.abort(new Error('already stopped'))
    await assert.rejects(gate.wait(route, controller.signal), /already stopped/)
    assert.equal(gate.heldCount(), 0)
  })

  it('releases waiters and stops timers on dispose', async () => {
    const { clock, gate } = setup()
    const wait = track(gate.wait(route))
    await flush()
    gate.dispose()
    await flush()
    assert.equal(wait.settled, true)
    assert.equal(options(gate).timer, undefined)
    assert.equal(clock.pending().length, 0)
    assert.equal(gate.shouldHold(route), false)
  })

  it('clears one rule timer and uses the next boundary after the timer fires', async () => {
    const { clock, gate } = setup({ now: at('2026-01-01T16:00:00Z') })
    clock.advanceTo(at('2026-01-01T17:00:00Z'))
    await flush()
    assert.equal(gate.shouldHold(route), false)
    assert.equal(clock.pending().length, 1)
    assert.equal(clock.pending()[0].at, at('2026-01-02T09:00:00Z'))
  })

  it('walks multiple windows and skips masked days, logging every peak window', async () => {
    const rules = normalizeRules([{
      provider: 'p',
      model: 'm',
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    }])
    const log = makeLogger()
    const { clock, gate } = setup({ now: at('2026-01-01T00:00:00Z'), rules, log })
    // New Year's Day is a holiday, so the first hold starts on Friday.
    assert.equal(gate.shouldHold(route), false)
    assert.equal(clock.pending()[0].at, at('2026-01-02T01:00:00Z'))
    clock.advanceTo(at('2026-01-02T01:30:00Z'))
    await flush()
    assert.equal(gate.shouldHold(route), true)
    const wait = track(gate.wait(route))
    await flush()
    assert.equal(log.messages.filter((entry) => entry[0] === 'info').some((entry) =>
      /01:00-04:00, 06:00-10:00 UTC/.test(entry[1]) && /Mon-Fri/.test(entry[1])), true)
    assert.equal(wait.settled, false)
    clock.advanceTo(at('2026-01-02T04:00:00Z'))
    await flush()
    assert.equal(wait.settled, true)
    assert.equal(gate.shouldHold(route), false)
    assert.equal(clock.pending()[0].at, at('2026-01-02T06:00:00Z'))
  })

  it('does not hold a masked route out of peak and holds an overnight tail until midnight', async () => {
    const fridayNights = normalizeRules([{
      provider: 'p',
      model: 'm',
      windows: [{ start: '22:00', end: '06:00' }],
      weekdays: [5],
    }])
    const { clock, gate, state } = setup({ now: at('2026-01-09T12:00:00Z'), rules: fridayNights })
    assert.equal(gate.shouldHold(route), false)
    assert.equal(clock.pending()[0].at, at('2026-01-09T22:00:00Z'))
    clock.advanceTo(at('2026-01-09T22:30:00Z'))
    await flush()
    assert.equal(gate.shouldHold(route), true)
    const wait = track(gate.wait(route))
    await flush()
    clock.advanceTo(at('2026-01-10T00:00:00Z'))
    await flush()
    assert.equal(wait.settled, true)
    assert.equal(clock.pending()[0].at, at('2026-01-16T00:00:00Z'))
    state.rules = []
    gate.refresh()
  })
})

function options(gate) {
  return gate
}
