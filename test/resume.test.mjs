import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PeakGate } from '../lib/gate.js'
import {
  ResumeManager,
  inFlightTurn,
  inProgressGoal,
  isNoResponseFailure,
  retryDelay,
  routeFromEvents,
  subagentMode,
} from '../lib/resume.js'
import { normalizeRules } from '../lib/schedule.js'
import { createClock, flush, makeLogger } from './helpers.mjs'

const at = (iso) => Date.parse(iso)
const openTurn = [
  { type: 'request/header', data: { header: { config: { provider: 'p', model: 'm' } } } },
  { type: 'turn/start', data: {} },
]
const closedTurn = [...openTurn, { type: 'turn/end', data: { reason: { kind: 'completed' } } }]
const activeGoal = {
  type: 'goal/change',
  data: {
    kind: 'goal/change',
    operation: 'set',
    roundsStarted: 1,
    goal: { id: 'g1', revision: 2, phase: 'active', maxGoalRounds: 10 },
  },
}

function session(id, events, header = {}) {
  return { header: { id, cwd: '/work', ...header }, events }
}

function makeHost({
  sessions = [],
  agents = {},
  goals,
  subagents,
  onPrompt,
  listSessions,
} = {}) {
  const logs = makeLogger()
  const prompts = []
  const resolvedRoots = []
  const listeners = new Map()
  const services = {}
  const ctx = {
    logger: logs,
    on(type, fn) {
      const list = listeners.get(type) ?? []
      list.push(fn)
      listeners.set(type, list)
      return () => {
        const current = listeners.get(type) ?? []
        listeners.set(type, current.filter((entry) => entry !== fn))
      }
    },
    emit(type, ...args) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(...args)
    },
    get(name) {
      return services[name]
    },
  }
  services.sessionQuery = {
    async listSessions() {
      if (listSessions) return listSessions()
      return sessions
    },
  }
  services.sessionPersistence = {
    async open(id) {
      const record = sessions.find((entry) => entry.header.id === id)
      if (record === undefined) throw new Error(`missing session ${id}`)
      return {
        async read() {
          return { events: record.events }
        },
        async close() {},
      }
    },
  }
  services.agents = { get: (id) => agents[id] }
  services.sessionController = {
    async prompt(request, signal) {
      const entry = { route: 'session', id: request.sessionId, request, signal }
      prompts.push(entry)
      if (onPrompt) await onPrompt(entry, ctx)
    },
    async resolveAgent(rootId) {
      resolvedRoots.push(rootId)
      if (agents[rootId] === undefined) {
        agents[rootId] = { id: rootId, status: 'idle' }
      }
      return { ok: true }
    },
  }
  if (goals !== undefined) services.goals = goals
  if (subagents !== undefined) services.subagents = subagents
  return { ctx, services, prompts, resolvedRoots, logs, agents }
}

function idleHost(host, id) {
  host.agents[id] = { id, status: 'idle' }
}

function makeManager(host, {
  enabled = true,
  rules = normalizeRules([{ provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00' }]),
  now = at('2026-01-01T18:00:00Z'),
  startupDelayMs = 0,
  maxAttempts = 3,
  retryBackoffMs = 0,
} = {}) {
  const clock = createClock(now)
  const state = { enabled, rules }
  const gate = new PeakGate({
    enabled: () => state.enabled,
    rules: () => state.rules,
    now: clock.now,
    timers: clock.timers,
    log: host.logs,
  })
  const manager = new ResumeManager({
    ctx: host.ctx,
    gate,
    enabled: () => state.enabled,
    rules: () => state.rules,
    now: clock.now,
    timers: clock.timers,
    log: host.logs,
    startupDelayMs,
    maxAttempts,
    retryBackoffMs,
    settleTimeoutMs: 10000,
  })
  const disposeManager = manager.dispose.bind(manager)
  manager.dispose = () => {
    disposeManager()
    gate.dispose()
  }
  return { clock, state, gate, manager }
}

function completePrompt() {
  return (entry, ctx) => {
    ctx.emit('session/event', { header: { id: entry.id } }, {
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })
  }
}

async function boot(instance) {
  instance.clock.advance(0)
  await flush(60)
}

describe('durable-log helpers', () => {
  it('classifies open, shutdown, no-response, and normal turns', () => {
    assert.deepEqual(inFlightTurn(openTurn), { kind: 'open' })
    assert.deepEqual(inFlightTurn([...openTurn, { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } } }]), { kind: 'shutdown' })
    assert.deepEqual(inFlightTurn([...openTurn, { type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'EMPTY_RESPONSE' } } } }]), { kind: 'no-response' })
    assert.equal(inFlightTurn(closedTurn), undefined)
    assert.equal(inFlightTurn([{ type: 'turn/end' }]), undefined)
  })

  it('recognizes no-response error codes and message fallbacks', () => {
    assert.equal(isNoResponseFailure({ kind: 'error', error: { code: 'PI_AI_ERROR' } }), true)
    assert.equal(isNoResponseFailure({ kind: 'error', error: { message: 'failed to generate a response' } }), true)
    assert.equal(isNoResponseFailure({ kind: 'error', error: { message: 'empty completion' } }), true)
    assert.equal(isNoResponseFailure({ kind: 'error', error: { code: 'OTHER' } }), false)
    assert.equal(isNoResponseFailure({ kind: 'completed' }), false)
  })

  it('records the last provider/model route across header, context, and selection events', () => {
    assert.deepEqual(routeFromEvents(openTurn), { provider: 'p', model: 'm' })
    assert.equal(routeFromEvents([{ type: 'turn/start' }]), undefined)
    assert.deepEqual(routeFromEvents([
      ...openTurn,
      { type: 'request/context', data: { provider: 'q', model: 'n' } },
      { type: 'model/selection', data: { provider: 'r', model: 's' } },
    ]), { provider: 'r', model: 's' })
  })

  it('folds the latest goal snapshot and only reports an active goal', () => {
    assert.deepEqual(inProgressGoal([activeGoal]), {
      id: 'g1',
      revision: 2,
      phase: 'active',
      roundsStarted: 1,
      maxGoalRounds: 10,
    })
    assert.equal(inProgressGoal([{ type: 'goal/change', data: { kind: 'goal/change', operation: 'clear' } }]), undefined)
    assert.equal(inProgressGoal([{ ...activeGoal, data: { ...activeGoal.data, goal: { ...activeGoal.data.goal, phase: 'complete' } } }]), undefined)
  })

  it('reads the first subagent descriptor mode', () => {
    assert.equal(subagentMode([{ type: 'subagent/descriptor', data: { mode: 'continuable' } }]), 'continuable')
    assert.equal(subagentMode([{ type: 'subagent/descriptor', data: { mode: 'continuable' } }, { type: 'subagent/descriptor', data: { mode: 'one-shot' } }]), 'continuable')
    assert.equal(subagentMode([{ type: 'subagent/descriptor', data: { mode: 'weird' } }]), undefined)
  })

  it('computes bounded jittered retry delays', () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const delay = retryDelay(1000, attempt)
      assert.ok(delay >= 500, String(delay))
      assert.ok(delay <= 30_000, String(delay))
    }
    assert.equal(retryDelay(0, 1), 0)
  })
})

describe('resume scan', () => {
  it('prompts only the eligible matching open sessions', async (t) => {
    const host = makeHost({
      sessions: [
        session('open', openTurn),
        session('other', [{ type: 'request/header', data: { header: { config: { provider: 'x', model: 'y' } } } }, { type: 'turn/start' }]),
        session('closed', closedTurn),
        session('running', openTurn),
        session('no-route', [{ type: 'turn/start' }]),
        session('no-cwd', openTurn, { cwd: undefined }),
      ],
      agents: { running: { id: 'running', status: 'running' } },
      onPrompt: completePrompt(),
    })
    idleHost(host, 'open')
    const instance = makeManager(host)
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.deepEqual(host.prompts.map((entry) => entry.id), ['open'])
    assert.equal(host.prompts[0].request.mode, 'queue')
    assert.deepEqual(host.prompts[0].request.content, [{ type: 'text', text: 'continue' }])
    assert.equal(instance.manager.pendingCount(), 0)
    assert.equal(instance.manager.activeCount(), 0)
  })

  it('respects the startup delay and skips scanning while disabled', async (t) => {
    const host = makeHost({ sessions: [session('s1', openTurn)], onPrompt: completePrompt() })
    const delayed = makeManager(host, { startupDelayMs: 5000 })
    t.after(() => delayed.manager.dispose())
    delayed.clock.advance(4999)
    await flush()
    assert.equal(host.prompts.length, 0)
    delayed.clock.advance(1)
    await flush(60)
    assert.deepEqual(host.prompts.map((entry) => entry.id), ['s1'])

    const disabledHost = makeHost({ sessions: [session('s2', openTurn)], onPrompt: completePrompt() })
    let listed = 0
    disabledHost.services.sessionQuery.listSessions = async () => {
      listed += 1
      return [session('s2', openTurn)]
    }
    const disabled = makeManager(disabledHost, { enabled: false })
    t.after(() => disabled.manager.dispose())
    await boot(disabled)
    assert.equal(listed, 0)
    assert.equal(disabledHost.prompts.length, 0)
  })

  it('queues matching sessions during peak and resumes them when the boundary opens', async (t) => {
    const host = makeHost({ sessions: [session('s1', openTurn)], onPrompt: completePrompt() })
    const instance = makeManager(host, { now: at('2026-01-01T10:00:00Z') })
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.equal(host.prompts.length, 0)
    assert.equal(instance.manager.pendingCount(), 1)
    instance.clock.advanceTo(at('2026-01-01T17:00:00Z'))
    await flush(60)
    assert.deepEqual(host.prompts.map((entry) => entry.id), ['s1'])
    assert.equal(instance.manager.pendingCount(), 0)
  })

  it('drops a queued session when its rule is removed', async (t) => {
    const host = makeHost({ sessions: [session('s1', openTurn)], onPrompt: completePrompt() })
    const instance = makeManager(host, { now: at('2026-01-01T10:00:00Z') })
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.equal(instance.manager.pendingCount(), 1)
    instance.state.rules = []
    instance.manager.processPending()
    assert.equal(instance.manager.pendingCount(), 0)
    assert.equal(host.prompts.length, 0)
  })

  it('re-arms a loaded idle session with an active goal without prompting', async (t) => {
    const resumes = []
    const goals = {
      get: () => undefined,
      resume: (agent, ref) => { resumes.push([agent.id, ref]) },
    }
    const host = makeHost({
      sessions: [session('s1', [...closedTurn, activeGoal])],
      agents: { s1: { id: 's1', status: 'idle' } },
      goals,
      onPrompt: completePrompt(),
    })
    const instance = makeManager(host)
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.deepEqual(resumes, [['s1', { id: 'g1', revision: 2 }]])
    assert.equal(host.prompts.length, 0)
  })

  it('prompts a closed session with an active goal when it is not loaded, then re-arms the goal', async (t) => {
    const resumes = []
    const goals = {
      get: () => undefined,
      resume: (agent, ref) => { resumes.push([agent.id, ref]) },
    }
    const host = makeHost({
      sessions: [session('s1', [...closedTurn, activeGoal])],
      goals,
      async onPrompt(entry, ctx) {
        idleHost(host, entry.id)
        ctx.emit('session/event', { header: { id: entry.id } }, {
          type: 'turn/end',
          data: { reason: { kind: 'completed' } },
        })
      },
    })
    const instance = makeManager(host)
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.deepEqual(host.prompts.map((entry) => entry.id), ['s1'])
    assert.deepEqual(resumes, [['s1', { id: 'g1', revision: 2 }]])
  })

  it('loads the tree root and delivers continuable subagents through the subagent runtime', async (t) => {
    const subagentPrompts = []
    const host = makeHost({
      sessions: [
        session('root', []),
        session('child', [
          { type: 'subagent/descriptor', data: { mode: 'continuable' } },
          ...openTurn,
        ], { origin: 'subagent', parentSession: 'root', delegationDepth: 1 }),
      ],
      subagents: {
        async prompt(request, signal) {
          const entry = { route: 'subagent', id: request.childSessionId, request, signal }
          subagentPrompts.push(entry)
          host.ctx.emit('session/event', { header: { id: request.childSessionId } }, {
            type: 'turn/end',
            data: { reason: { kind: 'completed' } },
          })
        },
      },
    })
    const instance = makeManager(host)
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.deepEqual(host.resolvedRoots, ['root'])
    assert.deepEqual(subagentPrompts.map((entry) => entry.id), ['child'])
    assert.equal(host.prompts.length, 0)
  })

  it('never prompts a one-shot subagent', async (t) => {
    const host = makeHost({
      sessions: [
        session('root', []),
        session('child', [
          { type: 'subagent/descriptor', data: { mode: 'one-shot' } },
          ...openTurn,
        ], { origin: 'subagent', parentSession: 'root', delegationDepth: 1 }),
      ],
      subagents: {
        async prompt() {
          throw new Error('one-shot should not be prompted')
        },
      },
    })
    const instance = makeManager(host)
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.equal(host.prompts.length, 0)
    assert.equal(host.resolvedRoots.length, 0)
    assert.match(host.logs.messages.map((entry) => entry[1]).join('\n'), /one-shot/)
  })

  it('retries a no-response turn and succeeds on the next attempt', async (t) => {
    let attempt = 0
    const host = makeHost({
      sessions: [session('s1', openTurn)],
      onPrompt(entry, ctx) {
        attempt += 1
        ctx.emit('session/event', { header: { id: entry.id } }, {
          type: 'turn/end',
          data: {
            reason: attempt === 1
              ? { kind: 'error', error: { code: 'EMPTY_RESPONSE' } }
              : { kind: 'completed' },
          },
        })
      },
    })
    const instance = makeManager(host, { maxAttempts: 3 })
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.equal(host.prompts.length, 2)
    assert.equal(instance.manager.activeCount(), 0)
  })

  it('stops after maxAttempts when every attempt produces no response', async (t) => {
    const host = makeHost({
      sessions: [session('s1', openTurn)],
      onPrompt(entry, ctx) {
        ctx.emit('session/event', { header: { id: entry.id } }, {
          type: 'turn/end',
          data: { reason: { kind: 'error', error: { code: 'PI_AI_ERROR' } } },
        })
      },
    })
    const instance = makeManager(host, { maxAttempts: 2 })
    t.after(() => instance.manager.dispose())
    await boot(instance)
    assert.equal(host.prompts.length, 2)
  })

  it('disposes timers and aborts an active settle', async (t) => {
    const host = makeHost({
      sessions: [session('s1', openTurn)],
      async onPrompt() {
        // Leave the turn open so dispose() has to cancel the watcher.
      },
    })
    const instance = makeManager(host)
    await boot(instance)
    assert.equal(host.prompts.length, 1)
    assert.equal(instance.manager.activeCount(), 1)
    instance.manager.dispose()
    await flush()
    assert.equal(instance.clock.pending().length, 0)
    assert.equal(instance.manager.pendingCount(), 0)
    t.after(() => instance.manager.dispose())
  })
})
