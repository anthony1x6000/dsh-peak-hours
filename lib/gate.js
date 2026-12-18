/**
 * PeakGate holds matching model calls while their route is in peak hours and
 * releases them when the window ends, the plugin is disabled, or the matching
 * rule changes. Each waiter owns an abort signal; timers are unref'd so a
 * waiting profile can still exit.
 *
 * The gate is a single timer plus subscriber set shared by every in-flight
 * call, so one boundary wakes any number of held calls.
 */

import { formatWeekdays, isPeakAt, nextPeakChange, nextPeakEnd, resolveRule } from './schedule.js'

export const realTimers = {
  set(fn, ms) {
    const handle = setTimeout(fn, ms)
    handle.unref?.()
    return handle
  },
  clear(handle) {
    clearTimeout(handle)
  },
}

function peakLabel(rule) {
  const windows = Array.isArray(rule?.windows) && rule.windows.length > 0
    ? rule.windows
    : [{ start: rule?.peakStart, end: rule?.peakEnd }]
  const range = windows
    .map((window) => `${window.start ?? '?'}-${window.end ?? '?'}`)
    .join(', ')
  const weekdays = formatWeekdays(rule?.weekdays)
  return weekdays === '' ? `peak ${range} UTC` : `peak ${range} UTC · ${weekdays}`
}

function abortError(signal) {
  const reason = signal?.reason
  if (reason !== undefined) return reason
  const error = new Error('peak-hours wait aborted')
  error.name = 'AbortError'
  return error
}

export class PeakGate {
  constructor({ enabled, rules, now = Date.now, timers = realTimers, log } = {}) {
    this.getEnabled = enabled ?? (() => true)
    this.getRules = rules ?? (() => [])
    this.now = now
    this.timers = timers
    this.log = log
    this.listeners = new Set()
    this.holding = 0
    this.timer = undefined
    this.timerAt = undefined
    this.disposed = false
    this.reschedule()
  }

  heldCount() {
    return this.holding
  }

  /** Observe boundary/config changes without waiting for a specific call. */
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  shouldHold(route) {
    if (this.disposed || !this.getEnabled()) return false
    const rule = resolveRule(this.getRules(), route)
    return rule !== undefined && isPeakAt(rule, this.now())
  }

  /**
   * Wait until the route is no longer in peak hours. Resolves immediately when
   * the route is allowed; rejects with the signal's reason on abort.
   */
  async wait(route, signal) {
    if (signal?.aborted) throw abortError(signal)
    if (!this.shouldHold(route)) return
    let logged = false
    this.holding += 1
    try {
      for (;;) {
        if (signal?.aborted) throw abortError(signal)
        if (this.disposed || !this.getEnabled()) return
        const rule = resolveRule(this.getRules(), route)
        if (rule === undefined || !isPeakAt(rule, this.now())) return
        if (!logged) {
          logged = true
          const end = nextPeakEnd(rule, this.now())
          this.log?.info?.(
            `peak-hours: holding ${route?.provider ?? '?'}/${route?.model ?? '?'} until `
            + `${end === undefined ? 'peak hours end' : new Date(end).toISOString()} `
            + `(${peakLabel(rule)})`,
          )
        }
        this.reschedule()
        await this.nextChange(signal)
      }
    } finally {
      this.holding -= 1
      if (logged) {
        this.log?.info?.(`peak-hours: released ${route?.provider ?? '?'}/${route?.model ?? '?'} request`)
      }
    }
  }

  nextChange(signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError(signal))
        return
      }
      const cleanup = () => {
        this.listeners.delete(onChange)
        signal?.removeEventListener('abort', onAbort)
      }
      const onChange = () => {
        cleanup()
        resolve()
      }
      const onAbort = () => {
        cleanup()
        reject(abortError(signal))
      }
      this.listeners.add(onChange)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  notify() {
    for (const listener of [...this.listeners]) listener()
  }

  /** Re-evaluate rules/locale state after a volatile configuration update. */
  refresh() {
    if (this.disposed) return
    this.reschedule()
    this.notify()
  }

  reschedule() {
    if (this.timer !== undefined) {
      this.timers.clear(this.timer)
      this.timer = undefined
      this.timerAt = undefined
    }
    if (this.disposed || !this.getEnabled()) return
    const now = this.now()
    let next
    for (const rule of this.getRules()) {
      const at = nextPeakChange(rule, now)
      if (at !== undefined && (next === undefined || at < next)) next = at
    }
    if (next === undefined) return
    this.timerAt = next
    this.timer = this.timers.set(() => {
      this.timer = undefined
      this.timerAt = undefined
      this.notify()
      this.reschedule()
    }, Math.max(1, next - now))
  }

  /** Release every waiter and stop the boundary timer. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    if (this.timer !== undefined) {
      this.timers.clear(this.timer)
      this.timer = undefined
      this.timerAt = undefined
    }
    this.notify()
  }
}
