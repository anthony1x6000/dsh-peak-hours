/**
 * Per-model peak hours for DeepSeek Harness.
 *
 * Rules name a provider and/or model and a UTC peak window. While a matching
 * model route is inside its peak window, the host half holds the model call at
 * the shared `llm/stream` waterfall and releases it when the window ends (or
 * when the plugin is disabled or the rule is changed). A second, boot-time
 * pass queues stored conversations that were left open during peak hours and
 * resumes them when off-peak begins.
 *
 * The sidebar button and Plugins-page row are provided by `client/client.js`;
 * the two API routes here carry the toggle state and same-origin fence.
 *
 * @module dsh-peak-hours
 */

import z from '@deepseek-ai/schemastery'
import { PeakGate, realTimers } from './lib/gate.js'
import { buildStatus, makeRoutes } from './lib/routes.js'
import { ResumeManager } from './lib/resume.js'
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
 * @param deps - test seam: `now`, `timers`, and `startupDelayMs`.
 */
export function apply(ctx, config = {}, deps = {}) {
  const now = deps.now ?? Date.now
  const timers = deps.timers ?? realTimers
  const startupDelayMs = deps.startupDelayMs ?? 8000
  const log = ctx.logger

  let normalizedRules = normalizeRules(readRules(config))
  let rulesValid = true
  const currentRules = () => (rulesValid ? normalizedRules : [])
  const isEnabled = () => readValue(config.enabled, true) !== false

  const gate = new PeakGate({
    enabled: isEnabled,
    rules: currentRules,
    now,
    timers,
    log,
  })

  const resume = new ResumeManager({
    ctx,
    gate,
    enabled: isEnabled,
    rules: currentRules,
    now,
    timers,
    log,
    startupDelayMs,
  })

  ctx.on('llm/stream', (options, next) => {
    if (!gate.shouldHold({ provider: options.provider, model: options.model })) return next()
    return deferStream(gate, options, next)
  })

  ctx.on('loader/volatile-update', () => {
    try {
      normalizedRules = normalizeRules(readRules(config))
      rulesValid = true
    } catch (error) {
      rulesValid = false
      log?.warn?.(`peak-hours: rules ignored: ${messageOf(error)}`)
    }
    gate.refresh()
    resume.processPending()
  })

  const status = () => {
    const time = now()
    return {
      ok: true,
      ...buildStatus({
        enabled: isEnabled(),
        rules: currentRules(),
        now: time,
        held: gate.heldCount(),
        pendingResumes: resume.pendingCount(),
      }),
    }
  }

  async function toggle() {
    const next = !isEnabled()
    const settings = getService(ctx, 'settings')
    const entryId = ctx.fiber?.entry?.options?.id ?? ROW_ID
    if (typeof settings?.update === 'function') {
      await settings.update(entryId, { enabled: next })
    } else {
      const editor = getService(ctx, 'configEditor')
      const entry = ctx.fiber?.entry
      if (typeof editor?.edit !== 'function' || entry === undefined) {
        throw new Error('peak-hours cannot persist the toggle in this profile')
      }
      await editor.edit(entry, (current) => ({ ...current, enabled: next }))
    }
    return { ...status(), ok: true }
  }

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => {
      const disposers = makeRoutes({ status, toggle }).map((route) => scope.webServer.register(route))
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'peak-hours: web routes')
  })

  ctx.effect(function* () {
    yield () => {
      resume.dispose()
      gate.dispose()
    }
  }, 'peak-hours lifecycle')
}

/** Exposed for tests of the host-level stream wrapper. */
export { deferStream }
