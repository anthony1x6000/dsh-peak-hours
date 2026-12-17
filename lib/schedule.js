/**
 * Pure UTC clock math for peak-hours rules.
 *
 * A rule selects a provider and/or model and defines a peak window with
 * half-open bounds [start, end). Windows may wrap past midnight; `end` on the
 * next day uses the same HH:MM spelling. `24:00` is accepted only as an end
 * time. Off-peak is the exact complement of peak, and optional explicit
 * off-peak bounds are validated against that complement.
 */

export const MINUTES_PER_DAY = 1440
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/

/** Parse a UTC clock value into minutes since midnight (1440 is 24:00). */
export function parseTime(value) {
  if (typeof value !== 'string') return undefined
  const match = TIME_PATTERN.exec(value.trim())
  if (!match) return undefined
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (minutes > 59) return undefined
  if (hours === 24 && minutes === 0) return MINUTES_PER_DAY
  if (hours > 23) return undefined
  return hours * 60 + minutes
}

/** Render minutes since midnight as HH:MM (24:00 for a full day's end). */
export function formatTime(totalMinutes) {
  if (totalMinutes === MINUTES_PER_DAY) return '24:00'
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** Current UTC time as minutes since midnight. */
export function utcMinutesOfDay(now) {
  const date = new Date(now)
  return date.getUTCHours() * 60 + date.getUTCMinutes()
}

function windowDuration(start, end) {
  if (start === end) return 0
  return end > start ? end - start : MINUTES_PER_DAY - start + end
}

/** True when the UTC minute of day lies inside [start, end). */
export function inWindow(minute, start, end) {
  const duration = windowDuration(start, end)
  if (duration <= 0) return false
  const offset = (((minute - start) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  return offset < duration
}

function selectorKey(provider, model) {
  return `${provider || '*'}\u0000${model || '*'}`
}

function ruleError(index, message) {
  return new Error(`peak-hours: rule ${index + 1}: ${message}`)
}

function trimField(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function parseRequiredWindow(rule, index, startKey, endKey) {
  const startText = trimField(rule[startKey])
  const endText = trimField(rule[endKey])
  if (startText === '' && endText === '') return undefined
  if (startText === '' || endText === '') {
    throw ruleError(index, `${startKey} and ${endKey} must be set together`)
  }
  const start = parseTime(startText)
  const end = parseTime(endText)
  if (start === undefined) throw ruleError(index, `${startKey} must be HH:MM (UTC, 24-hour clock)`)
  if (end === undefined) throw ruleError(index, `${endKey} must be HH:MM (UTC, 24-hour clock)`)
  if (start >= MINUTES_PER_DAY) throw ruleError(index, `${startKey} must be between 00:00 and 23:59`)
  if (start === end) throw ruleError(index, `${startKey} and ${endKey} must differ`)
  return { start, end }
}

/**
 * Validate and normalize rules, throwing on malformed input or duplicate
 * selectors. An inactive rule (both peak times blank) is kept so a partially
 * edited configuration cannot accidentally select a provider/model.
 */
export function normalizeRules(input) {
  if (!Array.isArray(input)) throw new Error('peak-hours: rules must be an array')
  const seen = new Set()
  const rules = []
  input.forEach((raw, index) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw ruleError(index, 'must be an object')
    }
    const provider = trimField(raw.provider)
    const model = trimField(raw.model)
    if (provider === '' && model === '') {
      throw ruleError(index, 'needs at least one of provider or model')
    }
    const key = selectorKey(provider, model)
    if (seen.has(key)) {
      throw ruleError(index, `duplicates the selector ${provider || '*'}/${model || '*'}`)
    }
    seen.add(key)

    const peak = parseRequiredWindow(raw, index, 'peakStart', 'peakEnd')
    if (peak === undefined) {
      if (trimField(raw.offPeakStart) !== '' || trimField(raw.offPeakEnd) !== '') {
        throw ruleError(index, 'off-peak bounds need a peak window')
      }
      rules.push({
        index,
        provider,
        model,
        active: false,
        peakStart: undefined,
        peakEnd: undefined,
        peakStartMin: undefined,
        peakEndMin: undefined,
        offPeakStart: undefined,
        offPeakEnd: undefined,
        offPeakStartMin: undefined,
        offPeakEndMin: undefined,
      })
      return
    }

    const peakDuration = windowDuration(peak.start, peak.end)
    const offTextStart = trimField(raw.offPeakStart)
    const offTextEnd = trimField(raw.offPeakEnd)
    if ((offTextStart === '') !== (offTextEnd === '')) {
      throw ruleError(index, 'offPeakStart and offPeakEnd must be set together (or both left blank)')
    }
    if (peakDuration >= MINUTES_PER_DAY) {
      if (offTextStart !== '' || offTextEnd !== '') {
        throw ruleError(index, 'off-peak bounds must be blank when peak covers the whole day')
      }
      rules.push({
        index,
        provider,
        model,
        active: true,
        peakStart: formatTime(peak.start),
        peakEnd: formatTime(peak.end),
        peakStartMin: peak.start,
        peakEndMin: peak.end,
        offPeakStart: undefined,
        offPeakEnd: undefined,
        offPeakStartMin: undefined,
        offPeakEndMin: undefined,
      })
      return
    }
    let offPeakStartMin
    let offPeakEndMin
    if (offTextStart === '') {
      offPeakStartMin = peak.end % MINUTES_PER_DAY
      offPeakEndMin = peak.start
    } else {
      offPeakStartMin = parseTime(offTextStart)
      offPeakEndMin = parseTime(offTextEnd)
      if (offPeakStartMin === undefined) {
        throw ruleError(index, 'offPeakStart must be HH:MM (UTC, 24-hour clock)')
      }
      if (offPeakEndMin === undefined) {
        throw ruleError(index, 'offPeakEnd must be HH:MM (UTC, 24-hour clock)')
      }
      const expectedStart = peak.end % MINUTES_PER_DAY
      const expectedEnd = peak.start
      if (offPeakStartMin % MINUTES_PER_DAY !== expectedStart
        || offPeakEndMin % MINUTES_PER_DAY !== expectedEnd) {
        throw ruleError(index, `off-peak must be the exact complement of peak (${formatTime(expectedStart)}-${formatTime(expectedEnd)})`)
      }
    }
    rules.push({
      index,
      provider,
      model,
      active: true,
      peakStart: formatTime(peak.start),
      peakEnd: formatTime(peak.end),
      peakStartMin: peak.start,
      peakEndMin: peak.end,
      offPeakStart: formatTime(offPeakStartMin),
      offPeakEnd: formatTime(offPeakEndMin),
      offPeakStartMin,
      offPeakEndMin,
    })
  })
  return rules
}

/**
 * Most-specific rule wins: provider+model beats model-only, which beats
 * provider-only. Rules match only when every stated selector field matches.
 */
export function resolveRule(rules, route) {
  let best
  let bestSpecificity = 0
  for (const rule of rules ?? []) {
    if (rule.provider && rule.provider !== route?.provider) continue
    if (rule.model && rule.model !== route?.model) continue
    const specificity = (rule.provider ? 1 : 0) + (rule.model ? 2 : 0)
    if (best === undefined || specificity > bestSpecificity) {
      best = rule
      bestSpecificity = specificity
    }
  }
  return best
}

/** True when the rule exists, is active, and its peak window contains `now`. */
export function isPeakAt(rule, now) {
  if (rule === undefined || rule === null || rule.active !== true) return false
  return inWindow(utcMinutesOfDay(now), rule.peakStartMin, rule.peakEndMin)
}

function utcBoundary(now, dayOffset, minutes) {
  const date = new Date(now)
  const midnight = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() + dayOffset,
    0,
    0,
    0,
    0,
  )
  return midnight + minutes * 60_000
}

/** Timestamp (ms) of the next peak start or peak end for an active rule. */
export function nextPeakChange(rule, now) {
  if (rule?.active !== true) return undefined
  if (windowDuration(rule.peakStartMin, rule.peakEndMin) >= MINUTES_PER_DAY) return undefined
  let next
  for (const dayOffset of [0, 1]) {
    for (const minutes of [rule.peakStartMin, rule.peakEndMin]) {
      const timestamp = utcBoundary(now, dayOffset, minutes)
      if (timestamp > now && (next === undefined || timestamp < next)) next = timestamp
    }
  }
  return next
}

/** Timestamp (ms) of the end of the current or next peak window. */
export function nextPeakEnd(rule, now) {
  if (rule?.active !== true) return undefined
  if (windowDuration(rule.peakStartMin, rule.peakEndMin) >= MINUTES_PER_DAY) return undefined
  let next
  for (const dayOffset of [0, 1]) {
    const timestamp = utcBoundary(now, dayOffset, rule.peakEndMin)
    if (timestamp > now && (next === undefined || timestamp < next)) next = timestamp
  }
  return next
}

/** Public, JSON-safe view of a normalized rule. */
export function describeRule(rule) {
  return {
    provider: rule.provider || null,
    model: rule.model || null,
    active: rule.active === true,
    peakStart: rule.peakStart ?? null,
    peakEnd: rule.peakEnd ?? null,
    offPeakStart: rule.offPeakStart ?? null,
    offPeakEnd: rule.offPeakEnd ?? null,
  }
}
