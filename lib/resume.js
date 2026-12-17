/**
 * Off-peak resume for conversations left open while their route was in peak
 * hours.
 *
 * This is the resume layer of `dsh-continue` adapted to peak-hours rules:
 * stored sessions are scanned once after startup, and a session whose last
 * route matches an active rule is queued when it still has an open turn, a
 * shutdown/no-response turn, or an in-progress goal. Queued sessions wait for
 * the next off-peak boundary (the PeakGate callback) before any prompt is sent.
 *
 * Live turns held by the model-stream gate resume on their own at the same
 * boundary; this manager repairs sessions whose host process was restarted
 * during peak hours, so nothing is left parked after the restart.
 */

import { randomUUID } from 'node:crypto'
import { isPeakAt, resolveRule } from './schedule.js'

const NO_RESPONSE_CODES = new Set(['PI_AI_ERROR', 'EMPTY_RESPONSE'])
const NO_RESPONSE_TEXT = /failed to generate a response|empty (?:response|completion)|no content generated/i
const RETRY_CEILING_MS = 30_000
const MINUTE_MS = 60_000

export const RESUME_DEFAULTS = {
  message: 'continue',
  startupDelayMs: 8_000,
  maxAttempts: 4,
  retryBackoffMs: 1_000,
  settleTimeoutMs: 30 * MINUTE_MS,
  continueSubagents: true,
  continueGoals: true,
}

export function isNoResponseFailure(reason) {
  if (reason?.kind !== 'error') return false
  const error = reason.error ?? {}
  if (typeof error.code === 'string' && NO_RESPONSE_CODES.has(error.code)) return true
  return NO_RESPONSE_TEXT.test(String(error.message ?? ''))
}

export function inFlightTurn(events) {
  let lastStart = -1
  let lastEnd = -1
  for (let index = 0; index < events.length; index += 1) {
    const type = events[index]?.type
    if (type === 'turn/start') lastStart = index
    else if (type === 'turn/end') lastEnd = index
  }
  if (lastStart < 0) return undefined
  if (lastStart > lastEnd) return { kind: 'open' }
  const reason = events[lastEnd]?.data?.reason
  if (reason?.kind === 'aborted' && reason?.reason?.kind === 'disposed') return { kind: 'shutdown' }
  if (isNoResponseFailure(reason)) return { kind: 'no-response' }
  return undefined
}

export function isSubagentHeader(header) {
  if (header === undefined || header === null) return false
  if (header.origin === 'subagent') return true
  return (header.delegationDepth ?? 0) > 0
}

export function subagentMode(events) {
  for (const event of events) {
    if (event?.type !== 'subagent/descriptor') continue
    const mode = event.data?.mode
    return mode === 'continuable' || mode === 'one-shot' ? mode : undefined
  }
  return undefined
}

export function isResumableHeader(header) {
  if (header === undefined || header === null) return false
  return header.cwd !== undefined
}

export function inProgressGoal(events) {
  let current
  for (const event of events) {
    if (event?.type !== 'goal/change') continue
    const data = event.data
    if (data === null || typeof data !== 'object' || data.kind !== 'goal/change') continue
    if (data.operation === 'clear') {
      current = undefined
      continue
    }
    const goal = data.goal
    if (goal === null || typeof goal !== 'object') continue
    if (typeof goal.id !== 'string' || goal.id.length === 0) continue
    if (!Number.isSafeInteger(goal.revision) || goal.revision < 1) continue
    if (typeof goal.phase !== 'string') continue
    current = {
      id: goal.id,
      revision: goal.revision,
      phase: goal.phase,
      roundsStarted: Number.isSafeInteger(data.roundsStarted) ? data.roundsStarted : 0,
      maxGoalRounds: Number.isSafeInteger(goal.maxGoalRounds) ? goal.maxGoalRounds : undefined,
    }
  }
  return current?.phase === 'active' ? current : undefined
}

/** The last provider/model route recorded in a session log. */
export function routeFromEvents(events) {
  let route
  for (const event of events) {
    if (event?.type === 'request/header') {
      const config = event.data?.header?.config ?? event.data?.config
      if (typeof config?.provider === 'string' && typeof config?.model === 'string') {
        route = { provider: config.provider, model: config.model }
      }
    } else if (event?.type === 'request/context') {
      if (typeof event.data?.provider === 'string' && typeof event.data?.model === 'string') {
        route = { provider: event.data.provider, model: event.data.model }
      }
    } else if (event?.type === 'model/selection') {
      if (typeof event.data?.provider === 'string' && typeof event.data?.model === 'string') {
        route = { provider: event.data.provider, model: event.data.model }
      }
    }
  }
  return route
}

export function retryDelay(baseMs, attempt) {
  if (!(baseMs > 0)) return 0
  const ceiling = Math.min(baseMs * 2 ** Math.max(0, attempt - 1), RETRY_CEILING_MS)
  return Math.round(ceiling / 2 + (Math.random() * ceiling) / 2)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function service(ctx, name) {
  try {
    return ctx?.get?.(name)
  } catch {
    return undefined
  }
}

function goalsService(ctx) {
  return service(ctx, 'goals')
}

function subagentRuntime(ctx) {
  return service(ctx, 'subagents')
}

function sessionIdOf(session) {
  return session?.header?.id ?? session?.id
}

function isRunning(ctx, id) {
  return service(ctx, 'agents')?.get?.(id)?.status === 'running'
}

function resumeGoal(ctx, id, goal) {
  const goals = goalsService(ctx)
  if (goals === null || typeof goals !== 'object' || typeof goals.resume !== 'function') return false
  const agent = service(ctx, 'agents')?.get?.(id)
  if (agent === undefined || agent === null) return false
  let ref = { id: goal.id, revision: goal.revision }
  try {
    const view = typeof goals.get === 'function' ? goals.get(agent) : undefined
    if (view !== undefined && view !== null) {
      if (view.phase !== 'active') return false
      if (view.activation === 'armed') return true
      ref = { id: view.id, revision: view.revision }
    }
  } catch {
    // A stale live view must not block a resume attempt on the durable fold.
  }
  try {
    goals.resume(agent, ref)
  } catch (error) {
    ctx.logger?.warn?.(`peak-hours: could not resume goal on session ${id}: ${messageOf(error)}`)
    return false
  }
  ctx.logger?.info?.(`peak-hours: resumed in-progress goal on session ${id}`)
  return true
}

function subagentRootId(headersById, header) {
  let current = header
  const seen = new Set([header.id])
  while (current?.parentSession !== undefined && !seen.has(current.parentSession)) {
    const parent = headersById.get(current.parentSession)
    if (parent === undefined) break
    seen.add(parent.id)
    current = parent
  }
  return current !== undefined && !isSubagentHeader(current) ? current.id : undefined
}

async function ensureSubagentRoot(ctx, rootId, cache) {
  if (rootId === undefined) return
  if (service(ctx, 'agents')?.get?.(rootId) !== undefined) return
  let loading = cache.get(rootId)
  if (loading === undefined) {
    loading = (async () => {
      try {
        const found = await service(ctx, 'sessionController')?.resolveAgent?.(rootId)
        if (found?.error !== undefined) {
          ctx.logger?.warn?.(
            `peak-hours: could not load subagent root ${rootId}: ${messageOf(found.error)}`,
          )
        }
      } catch (error) {
        ctx.logger?.warn?.(`peak-hours: could not load subagent root ${rootId}: ${messageOf(error)}`)
      }
    })()
    cache.set(rootId, loading)
  }
  await loading
}

function watchTurn(ctx, id, timeoutMs, abortSignal) {
  let resolve
  const done = new Promise((settle) => {
    resolve = settle
  })
  let finished = false
  let off
  let offAbort
  let timer
  const finish = (reason) => {
    if (finished) return
    finished = true
    if (timer !== undefined) clearTimeout(timer)
    try {
      off?.()
    } catch {
      // A feed that already dropped the listener must not fail the scan.
    }
    try {
      offAbort?.()
    } catch {
      // An already-disposed abort signal is harmless.
    }
    resolve(reason)
  }
  if (typeof ctx.on === 'function') {
    off = ctx.on('session/event', (session, event) => {
      if (sessionIdOf(session) !== id) return
      if (event?.type !== 'turn/end') return
      const reason = event.data?.reason
      if (reason?.kind === 'interrupted') return
      finish(reason)
    })
  }
  if (abortSignal !== undefined) {
    if (abortSignal.aborted) finish(undefined)
    else {
      const onAbort = () => finish(undefined)
      abortSignal.addEventListener('abort', onAbort, { once: true })
      offAbort = () => abortSignal.removeEventListener('abort', onAbort)
    }
  }
  timer = setTimeout(() => finish(undefined), Math.max(0, timeoutMs))
  timer?.unref?.()
  return { done, cancel: () => finish(undefined) }
}

async function deliver(ctx, id, route, message, signal) {
  if (route === 'subagent') {
    const runtime = subagentRuntime(ctx)
    if (runtime === undefined || typeof runtime.prompt !== 'function') {
      throw new Error('the subagent runtime is not mounted')
    }
    await runtime.prompt({
      requestId: randomUUID(),
      childSessionId: id,
      delivery: 'queue',
      content: [{ type: 'text', text: message }],
    }, signal)
    return
  }
  const sessionController = service(ctx, 'sessionController')
  if (sessionController === undefined || typeof sessionController.prompt !== 'function') {
    throw new Error('the session controller is not mounted')
  }
  await sessionController.prompt({
    requestId: randomUUID(),
    sessionId: id,
    mode: 'queue',
    content: [{ type: 'text', text: message }],
  }, signal)
}

function delay(ms, signal) {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    timer.unref?.()
    const onAbort = () => {
      cleanup()
      resolve()
    }
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class ResumeManager {
  constructor({
    ctx,
    gate,
    enabled,
    rules,
    now = Date.now,
    timers = { set: (fn, ms) => { const h = setTimeout(fn, ms); h.unref?.(); return h }, clear: (h) => clearTimeout(h) },
    log,
    startupDelayMs = RESUME_DEFAULTS.startupDelayMs,
    message = RESUME_DEFAULTS.message,
    maxAttempts = RESUME_DEFAULTS.maxAttempts,
    retryBackoffMs = RESUME_DEFAULTS.retryBackoffMs,
    settleTimeoutMs = RESUME_DEFAULTS.settleTimeoutMs,
    continueSubagents = RESUME_DEFAULTS.continueSubagents,
    continueGoals = RESUME_DEFAULTS.continueGoals,
  }) {
    this.ctx = ctx
    this.gate = gate
    this.enabled = enabled ?? (() => true)
    this.rules = rules ?? (() => [])
    this.now = now
    this.timers = timers
    this.log = log
    this.message = message
    this.maxAttempts = Math.max(1, Math.floor(maxAttempts))
    this.retryBackoffMs = retryBackoffMs
    this.settleTimeoutMs = settleTimeoutMs
    this.continueSubagents = continueSubagents !== false
    this.continueGoals = continueGoals !== false
    this.pending = new Map()
    this.headersById = new Map()
    this.active = 0
    this.disposed = false
    this.scanning = false
    this.scanned = false
    this.scanTimer = undefined
    this.abort = new AbortController()
    this.offGate = gate?.subscribe?.(() => this.onGateChange())
    this.scheduleScan(startupDelayMs)
  }

  pendingCount() {
    return this.pending.size
  }

  activeCount() {
    return this.active
  }

  scheduleScan(delay) {
    if (this.disposed || this.scanTimer !== undefined || this.scanning) return
    this.scanTimer = this.timers.set(() => {
      this.scanTimer = undefined
      void this.scan()
    }, Math.max(0, delay))
  }

  onGateChange() {
    if (this.disposed) return
    if (!this.enabled()) {
      this.pending.clear()
      return
    }
    if (!this.scanned && !this.scanning && this.scanTimer === undefined) {
      // The plugin was disabled before its first scan and has just been
      // enabled. Queue the boot scan now instead of waiting for a restart.
      this.scheduleScan(0)
    }
    void this.processPending()
  }

  async scan() {
    if (this.disposed || this.scanning || !this.enabled()) return
    this.scanning = true
    try {
      const query = service(this.ctx, 'sessionQuery')
      if (query === undefined || typeof query.listSessions !== 'function') return
      const records = await query.listSessions()
      if (this.disposed || !this.enabled()) return
      const headersById = new Map()
      for (const record of records) {
        if (record?.header?.id !== undefined) headersById.set(record.header.id, record.header)
      }
      this.headersById = headersById
      for (const record of records) {
        if (this.disposed || !this.enabled()) return
        const header = record?.header
        if (!isResumableHeader(header)) continue
        const id = header.id
        const events = await this.readEvents(id)
        if (events === undefined) continue
        const route = routeFromEvents(events)
        if (route === undefined) continue
        const rule = resolveRule(this.rules(), route)
        if (rule === undefined) continue
        const turn = inFlightTurn(events)
        const goal = this.continueGoals ? inProgressGoal(events) : undefined
        if (turn === undefined && goal === undefined) continue
        const subagent = isSubagentHeader(header)
        if (subagent) {
          if (!this.continueSubagents) continue
          const mode = subagentMode(events)
          if (mode === 'one-shot') {
            this.log?.info?.(
              `peak-hours: subagent ${id} is one-shot and cannot be cold-resumed; leaving it to its parent`,
            )
            continue
          }
          if (mode === undefined && !events.some((event) => event?.type === 'request/header')) continue
        }
        this.pending.set(id, { header, route })
      }
    } catch (error) {
      this.log?.warn?.(`peak-hours: resume scan failed: ${messageOf(error)}`)
    } finally {
      this.scanning = false
      this.scanned = true
    }
    void this.processPending()
  }

  processPending() {
    if (this.disposed || !this.enabled() || this.pending.size === 0) return
    const now = this.now()
    for (const [id, item] of [...this.pending]) {
      if (this.disposed || !this.enabled()) return
      const rule = resolveRule(this.rules(), item.route)
      if (rule === undefined) {
        this.pending.delete(id)
        continue
      }
      if (isPeakAt(rule, now)) continue
      this.pending.delete(id)
      void this.resumeSession(id, item)
    }
  }

  async resumeSession(id, item) {
    if (this.disposed || !this.enabled()) return
    const events = await this.readEvents(id)
    if (events === undefined || this.disposed || !this.enabled()) return
    if (isRunning(this.ctx, id)) return
    const route = routeFromEvents(events) ?? item.route
    const rule = resolveRule(this.rules(), route)
    if (rule === undefined) return
    if (isPeakAt(rule, this.now())) {
      if (!this.disposed && this.enabled()) this.pending.set(id, { ...item, route })
      return
    }
    const turn = inFlightTurn(events)
    const goal = this.continueGoals ? inProgressGoal(events) : undefined
    if (turn === undefined && goal === undefined) return
    const subagent = isSubagentHeader(item.header)
    if (subagent) {
      if (!this.continueSubagents) return
      const mode = subagentMode(events)
      if (mode === 'one-shot') return
      if (mode === undefined && !events.some((event) => event?.type === 'request/header')) return
    }
    if (turn === undefined && goal !== undefined && resumeGoal(this.ctx, id, goal)) {
      this.log?.info?.(`peak-hours: resumed in-progress goal on session ${id}`)
      return
    }
    if (subagent) {
      const root = subagentRootId(this.headersById, item.header)
      const rootLoads = new Map()
      await ensureSubagentRoot(this.ctx, root, rootLoads)
      if (isRunning(this.ctx, id) || this.disposed || !this.enabled()) return
      if (isPeakAt(rule, this.now())) {
        if (!this.disposed && this.enabled()) this.pending.set(id, { ...item, route })
        return
      }
    }
    this.active += 1
    try {
      const started = await this.startContinue(id, subagent ? 'subagent' : 'session', item.header)
      if (started === undefined) return
      if (goal !== undefined) {
        if (resumeGoal(this.ctx, id, goal)) {
          this.log?.info?.(`peak-hours: resumed in-progress goal on session ${id}`)
        }
      }
      await this.settleContinue(started)
    } catch (error) {
      this.log?.warn?.(`peak-hours: could not continue session ${id}: ${messageOf(error)}`)
    } finally {
      this.active -= 1
    }
  }

  async startContinue(id, route, header) {
    const settle = watchTurn(this.ctx, id, this.settleTimeoutMs, this.abort.signal)
    try {
      await deliver(this.ctx, id, route, this.message, this.abort.signal)
    } catch (error) {
      settle.cancel()
      this.log?.warn?.(`peak-hours: could not continue session ${id}: ${messageOf(error)}`)
      return undefined
    }
    return { id, route, header, settle, attempt: 1 }
  }

  async settleContinue(started) {
    let { settle, attempt } = started
    for (;;) {
      const reason = await settle.done
      if (this.abort.signal.aborted || this.disposed) return false
      if (reason === undefined) {
        this.log?.warn?.(`peak-hours: session ${started.id} did not report a finished turn; not retrying`)
        return false
      }
      if (!isNoResponseFailure(reason)) {
        if (reason.kind === 'error') {
          this.log?.warn?.(
            `peak-hours: continued session ${started.id} ended with ${reason.error?.code ?? reason.error?.message ?? 'an error'}`,
          )
          return false
        }
        this.log?.info?.(`peak-hours: continued interrupted session ${started.id}`)
        return true
      }
      this.log?.warn?.(
        `peak-hours: session ${started.id} produced no response (attempt ${attempt}/${this.maxAttempts})`
        + (attempt < this.maxAttempts ? '; retrying' : '; giving up'),
      )
      if (attempt >= this.maxAttempts) return false
      await delay(retryDelay(this.retryBackoffMs, attempt), this.abort.signal)
      if (this.abort.signal.aborted || this.disposed || !this.enabled()) return false
      if (isRunning(this.ctx, started.id)) return false
      const events = await this.readEvents(started.id)
      if (events === undefined) return false
      const route = routeFromEvents(events) ?? started.route
      const rule = resolveRule(this.rules(), route)
      // A new peak window may have started during the backoff. Put the
      // session back in the queue rather than prompting inside peak hours.
      if (rule !== undefined && isPeakAt(rule, this.now())) {
        this.pending.set(started.id, { header: started.header, route })
        return false
      }
      attempt += 1
      const next = await this.startContinue(started.id, started.route, started.header)
      if (next === undefined) return false
      settle = next.settle
    }
  }

  async readEvents(id) {
    const persistence = service(this.ctx, 'sessionPersistence')
    if (persistence === undefined || typeof persistence.open !== 'function') return undefined
    try {
      const handle = await persistence.open(id, 'read')
      try {
        return (await handle.read()).events
      } finally {
        await handle.close()
      }
    } catch (error) {
      this.log?.warn?.(`peak-hours: could not read session ${id}: ${messageOf(error)}`)
      return undefined
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    if (this.scanTimer !== undefined) {
      this.timers.clear(this.scanTimer)
      this.scanTimer = undefined
    }
    try {
      this.offGate?.()
    } catch {
      // Disposing a already-removed gate listener is harmless.
    }
    this.abort.abort()
    this.pending.clear()
  }
}
