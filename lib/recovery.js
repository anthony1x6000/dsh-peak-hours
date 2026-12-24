/**
 * Peak-hours policy for `dsh-continue`'s `continueRecovery` service.
 *
 * The plugin no longer carries its own recovery scanner: dsh-continue scans
 * stored sessions and asks each registered policy whether to resume, defer,
 * or drop a candidate. This policy answers with the peak schedule:
 * - a matching route inside peak hours is deferred and remembered;
 * - a matching route outside peak hours is resumed;
 * - a session this policy deferred is dropped when its rule disappears or the
 *   plugin is disabled;
 * - every other candidate is left to the default scan.
 */

import { isPeakAt, resolveRule } from './schedule.js'

/** Policy id registered with the `continueRecovery` service. */
export const POLICY_ID = 'peak-hours'

/**
 * Build the peak-hours recovery policy.
 * @param {object} deps - live plugin state.
 * @param {() => boolean} deps.enabled - whether peak scheduling is enabled.
 * @param {() => object[]} deps.rules - current normalized rules.
 * @param {() => number} deps.now - current UTC time in milliseconds.
 * @returns {{decide: Function, deferredCount: () => number, dispose: () => void}}
 */
export function createPeakPolicy({ enabled, rules, now }) {
  const deferred = new Set()

  function decide(candidate) {
    const id = candidate?.id
    if (typeof id !== 'string' || id.length === 0) return undefined
    const held = deferred.has(id)
    if (!enabled()) {
      deferred.delete(id)
      return held ? 'drop' : undefined
    }
    const rule = candidate.route === undefined
      ? undefined
      : resolveRule(rules(), candidate.route)
    if (rule === undefined) {
      deferred.delete(id)
      return held ? 'drop' : undefined
    }
    if (isPeakAt(rule, now())) {
      deferred.add(id)
      return 'defer'
    }
    deferred.delete(id)
    return 'resume'
  }

  return {
    decide,
    deferredCount: () => deferred.size,
    dispose: () => deferred.clear(),
  }
}
