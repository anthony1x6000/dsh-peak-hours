/**
 * Per-model peak hours for DeepSeek Harness.
 *
 * Rules name a provider and/or model, one or more UTC peak windows, and an
 * optional weekday and holiday mask. While a matching model route is inside
 * peak hours, the host half holds the model call at the shared `llm/stream`
 * waterfall and releases it when the window ends (or when the plugin is
 * disabled or the rule is changed). A registered `continueRecovery` policy
 * asks `dsh-continue` to hold stored conversations left open during peak
 * hours and resume them when off-peak begins.
 *
 * The sidebar dropdown, schedule editor, and Plugins-page row are provided by
 * `client/client.js`; the three API routes here carry status, toggle state,
 * rule edits, and the same-origin fence.
 *
 * @module dsh-peak-hours
 */

import z from '@deepseek-ai/schemastery'
import { PeakGate, realTimers } from './lib/gate.js'
import { buildStatus, makeRoutes } from './lib/routes.js'
import { presetRule } from './lib/presets.js'
import { createPeakPolicy, POLICY_ID } from './lib/recovery.js'
import { normalizeRules } from './lib/schedule.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'peak-hours'

/** Row id from cordis.patch.yml, and the settings namespace fallback. */
export const ROW_ID = 'peak-hours'

const ruleSchema = z.object({
  provider: z.string().description('Provider route to match; blank matches any provider.'),
  model: z.string().description('Model id to match; blank matches any model.'),
  peakStart: z.string().description('Peak window start in UTC, 24-hour HH:MM.'),
  peakEnd: z.string().description('Peak window end in UTC, HH:MM (24:00 is allowed).'),
  offPeakStart: z.string().description('Optional off-peak start; blank derives the exact complement.'),
  offPeakEnd: z.string().description('Optional off-peak end; blank derives the exact complement.'),
  windows: z.array(z.object({
    start: z.string(),
    end: z.string(),
  })).description('Peak windows as {start, end} UTC HH:MM pairs; replaces peakStart/peakEnd.'),
  weekdays: z.array(z.number()).description('ISO weekday numbers 1=Monday..7=Sunday; blank means every day.'),
  holidays: z.array(z.string()).description('UTC dates (YYYY-MM-DD) that are off-peak for the whole day.'),
})

/**
 * Config schema. Both fields are volatile: the Plugins-page row edits them
 * without remounting the plugin, and the sidebar toggle persists `enabled`.
 */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile().description(
    'Hold matching model calls during peak hours and resume conversations off-peak.',
  ),
  rules: z.array(ruleSchema).default([]).volatile().description(
    'Peak-hours rules. Most specific wins: provider+model > model > provider.',
  ),
})

function readValue(value, fallback) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') return value.get()
  return value === undefined ? fallback : value
}

function readRules(config) {
  const rules = readValue(config?.rules, [])
  return Array.isArray(rules) ? rules : []
}

function getService(ctx, serviceName) {
  try {
    return ctx.get?.(serviceName)
  } catch {
    return undefined
  }
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Delay the model stream until the gate allows it, then continue with the
 * host's next waterfall stage. The request header and user message were
 * already persisted before `llm/stream`, so releasing the stream resumes the
 * same turn after peak hours.
 */
async function* deferStream(gate, options, next) {
  await gate.wait({ provider: options.provider, model: options.model }, options.signal)
  yield* next()
}

/**
 * Register the plugin.
 *
 * @param ctx - Cordis context.
 * @param config - plugin config (volatile fields may be live references).
 * @param deps - test seam: `now` and `timers`.
 */
export function apply(ctx, config = {}, deps = {}) {
  const now = deps.now ?? Date.now
  const timers = deps.timers ?? realTimers
  const log = ctx.logger

  let normalizedRules = normalizeRules(readRules(config))
  let rulesValid = true
  const currentRules = () => (rulesValid ? normalizedRules : [])
  const isEnabled = () => readValue(config.enabled, true) !== false
  let writeQueue = Promise.resolve()

  function refreshRules() {
    try {
      normalizedRules = normalizeRules(readRules(config))
      rulesValid = true
    } catch (error) {
      rulesValid = false
      log?.warn?.(`peak-hours: rules ignored: ${messageOf(error)}`)
    }
    gate.refresh()
  }

  function serializeWrite(task) {
    const run = writeQueue.then(task, task)
    writeQueue = run.then(() => undefined, () => undefined)
    return run
  }

  const gate = new PeakGate({
    enabled: isEnabled,
    rules: currentRules,
    now,
    timers,
    log,
  })

  const recoveryPolicy = createPeakPolicy({
    enabled: isEnabled,
    rules: currentRules,
    now,
  })
  let recoveryService

  function requestPending() {
    if (recoveryService === undefined || typeof recoveryService.processPending !== 'function') return
    try {
      Promise.resolve(recoveryService.processPending()).catch((error) => {
        log?.warn?.(`peak-hours: could not process pending resumes: ${messageOf(error)}`)
      })
    } catch (error) {
      log?.warn?.(`peak-hours: could not process pending resumes: ${messageOf(error)}`)
    }
  }

  function pendingResumes() {
    if (recoveryService === undefined || typeof recoveryService.pendingCount !== 'function') return 0
    try {
      return recoveryService.pendingCount(POLICY_ID)
    } catch {
      return 0
    }
  }

  const offGate = gate.subscribe(requestPending)

  ctx.inject(['continueRecovery'], (scope) => {
    scope.effect(() => {
      const service = scope.continueRecovery ?? getService(scope, 'continueRecovery')
      if (service === undefined || typeof service.registerPolicy !== 'function') return
      let unregister
      try {
        unregister = service.registerPolicy(POLICY_ID, (candidate) => recoveryPolicy.decide(candidate))
      } catch (error) {
        log?.warn?.(`peak-hours: could not register recovery policy: ${messageOf(error)}`)
        return
      }
      recoveryService = service
      return () => {
        if (recoveryService === service) recoveryService = undefined
        try {
          unregister?.()
        } catch (error) {
          log?.warn?.(`peak-hours: could not unregister recovery policy: ${messageOf(error)}`)
        }
      }
    }, 'peak-hours: recovery policy')
  })

  ctx.on('llm/stream', (options, next) => {
    if (!gate.shouldHold({ provider: options.provider, model: options.model })) return next()
    return deferStream(gate, options, next)
  })

  ctx.on('loader/volatile-update', refreshRules)

  const status = () => {
    const time = now()
    return {
      ok: true,
      ...buildStatus({
        enabled: isEnabled(),
        rules: currentRules(),
        now: time,
        held: gate.heldCount(),
        pendingResumes: pendingResumes(),
      }),
    }
  }

  async function persist(patch, missingMessage) {
    const settings = getService(ctx, 'settings')
    const entryId = ctx.fiber?.entry?.options?.id ?? ROW_ID
    if (typeof settings?.update === 'function') {
      await settings.update(entryId, patch)
      return
    }
    const editor = getService(ctx, 'configEditor')
    const entry = ctx.fiber?.entry
    if (typeof editor?.edit !== 'function' || entry === undefined) {
      throw new Error(missingMessage)
    }
    await editor.edit(entry, (current) => ({ ...current, ...patch }))
  }

  async function toggle() {
    return serializeWrite(async () => {
      const next = !isEnabled()
      await persist({ enabled: next }, 'peak-hours cannot persist the toggle in this profile')
      return { ...status(), ok: true }
    })
  }

  function selectorOf(rule) {
    if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) return undefined
    const provider = typeof rule.provider === 'string' ? rule.provider.trim() : ''
    const model = typeof rule.model === 'string' ? rule.model.trim() : ''
    return { provider, model }
  }

  function badRequest(message) {
    const error = new Error(message)
    error.statusCode = 400
    return error
  }

  async function schedule(payload) {
    return serializeWrite(async () => {
      const action = payload.action === undefined || payload.action === null ? 'set' : payload.action
      if (action !== 'set' && action !== 'remove') {
        throw badRequest(`unsupported schedule action: ${String(action)}`)
      }
      const provider = typeof payload.provider === 'string' ? payload.provider.trim() : ''
      const model = typeof payload.model === 'string' ? payload.model.trim() : ''
      if (provider === '' && model === '') throw badRequest('choose a provider or model for the schedule')

      const current = readRules(config)
      const rest = current.filter((rule) => {
        const selector = selectorOf(rule)
        return selector === undefined || selector.provider !== provider || selector.model !== model
      })

      if (action === 'remove' && rest.length === current.length) {
        return { ...status(), ok: true }
      }

      let next
      if (action === 'remove') {
        next = rest
      } else {
        let rule
        if (payload.preset !== undefined && payload.preset !== null) {
          const presetId = typeof payload.preset === 'string' ? payload.preset.trim() : ''
          rule = presetRule(presetId, { provider, model })
          if (rule === undefined) throw badRequest(`unknown preset: ${String(payload.preset)}`)
        } else if (payload.windows !== undefined && payload.windows !== null) {
          rule = {
            ...(provider === '' ? {} : { provider }),
            ...(model === '' ? {} : { model }),
            windows: payload.windows,
            ...(payload.weekdays === undefined ? {} : { weekdays: payload.weekdays }),
            ...(payload.holidays === undefined ? {} : { holidays: payload.holidays }),
          }
        } else {
          const peakStart = typeof payload.peakStart === 'string' ? payload.peakStart.trim() : ''
          const peakEnd = typeof payload.peakEnd === 'string' ? payload.peakEnd.trim() : ''
          if (peakStart === '' && peakEnd === '') {
            throw badRequest('peakStart and peakEnd, windows, or a preset are required')
          }
          rule = {
            ...(provider === '' ? {} : { provider }),
            ...(model === '' ? {} : { model }),
            peakStart,
            peakEnd,
            ...(payload.weekdays === undefined ? {} : { weekdays: payload.weekdays }),
            ...(payload.holidays === undefined ? {} : { holidays: payload.holidays }),
          }
        }
        next = [...rest, rule]
      }

      try {
        normalizeRules(next)
      } catch (error) {
        if (error !== null && typeof error === 'object') error.statusCode = 400
        throw error
      }

      await persist({ rules: next }, 'peak-hours cannot persist schedule changes in this profile')
      refreshRules()
      return { ...status(), ok: true }
    })
  }

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => {
      const disposers = makeRoutes({ status, toggle, schedule }).map((route) => scope.webServer.register(route))
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'peak-hours: web routes')
  })

  ctx.effect(function* () {
    yield () => {
      offGate()
      recoveryPolicy.dispose()
      gate.dispose()
    }
  }, 'peak-hours lifecycle')
}

/** Exposed for tests of the host-level stream wrapper. */
export { deferStream }
