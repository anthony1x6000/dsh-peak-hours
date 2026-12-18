/**
 * Pure UTC clock math for peak-hours rules.
 *
 * A rule selects a provider and/or model. Peak time is any of its UTC windows
 * (half-open [start, end); windows may wrap past midnight, and `24:00` is
 * accepted only as an end time). Weekdays use ISO numbering 1=Monday..7=Sunday
 * and holidays are full UTC days excluded from peak. The UTC day of each
 * instant decides the weekday and holiday mask, so an overnight window applies
 * only on its allowed start days. Legacy rules carry a single peakStart/peakEnd
 * pair plus an optional explicit off-peak complement.
 */

export const MINUTES_PER_DAY = 1440
const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]
const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MAX_SCAN_DAYS = 366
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

function parseWindowEntry(entry, index, position) {
  const label = `windows[${position}]`
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw ruleError(index, `${label} must be an object with peakStart and peakEnd`)
  }
  const startText = trimField(entry.start)
  const endText = trimField(entry.end)
  if (startText === '' && endText === '') {
    throw ruleError(index, `${label} peakStart and peakEnd must be set together`)
  }
  if (startText === '' || endText === '') {
    throw ruleError(index, `${label} peakStart and peakEnd must be set together`)
  }
  const start = parseTime(startText)
  const end = parseTime(endText)
  if (start === undefined) throw ruleError(index, `${label} peakStart must be HH:MM (UTC, 24-hour clock)`)
  if (end === undefined) throw ruleError(index, `${label} peakEnd must be HH:MM (UTC, 24-hour clock)`)
  if (start >= MINUTES_PER_DAY) throw ruleError(index, `${label} peakStart must be between 00:00 and 23:59`)
  if (start === end) throw ruleError(index, `${label} peakStart and peakEnd must differ`)
  return { start: formatTime(start), end: formatTime(end), startMin: start, endMin: end }
}

function parseWindowsField(rule, index) {
  if (rule.windows === undefined || rule.windows === null) return undefined
  if (!Array.isArray(rule.windows)) throw ruleError(index, 'windows must be an array')
  if (rule.windows.length === 0) return undefined
  return rule.windows.map((entry, position) => parseWindowEntry(entry, index, position))
}

function parseWeekdays(raw, index) {
  if (raw === undefined || raw === null) return [...ALL_WEEKDAYS]
  if (!Array.isArray(raw)) throw ruleError(index, 'weekdays must be an array of ISO weekdays 1-7')
  const seen = new Set()
  for (const value of raw) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 7) {
      throw ruleError(index, 'weekdays must contain ISO weekday numbers 1-7 (1=Monday)')
    }
    seen.add(value)
  }
  if (seen.size === 0) return [...ALL_WEEKDAYS]
  return [...seen].sort((a, b) => a - b)
}

function parseHolidayDate(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  const match = DATE_PATTERN.exec(text)
  if (!match) return undefined
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return undefined
  }
  return text
}

function parseHolidays(raw, index) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw ruleError(index, 'holidays must be an array of YYYY-MM-DD dates')
  const set = new Set()
  for (const value of raw) {
    const date = parseHolidayDate(value)
    if (date === undefined) throw ruleError(index, 'holidays must contain valid YYYY-MM-DD dates')
    set.add(date)
  }
  return [...set].sort()
}

/**
 * Validate and normalize rules, throwing on malformed input or duplicate
 * selectors. An inactive rule (no peak window) is kept so a partially edited
 * configuration cannot accidentally select a provider/model.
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

    const weekdays = parseWeekdays(raw.weekdays, index)
    const holidays = parseHolidays(raw.holidays, index)
    const hasLegacyPeak = trimField(raw.peakStart) !== '' || trimField(raw.peakEnd) !== ''
    const windowsField = parseWindowsField(raw, index)
    if (windowsField !== undefined && hasLegacyPeak) {
      throw ruleError(index, 'windows and peakStart/peakEnd cannot both be set')
    }

    let windows = windowsField
    let offPeakStart
    let offPeakEnd
    let offPeakStartMin
    let offPeakEndMin
    if (windows === undefined) {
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
          windows: [],
          weekdays,
          holidays,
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
      windows = [{ start: formatTime(peak.start), end: formatTime(peak.end), startMin: peak.start, endMin: peak.end }]
      const peakDuration = windowDuration(peak.start, peak.end)
      const offTextStart = trimField(raw.offPeakStart)
      const offTextEnd = trimField(raw.offPeakEnd)
      if ((offTextStart === '') !== (offTextEnd === '')) {
        throw ruleError(index, 'offPeakStart and offPeakEnd must be set together (or both left blank)')
      }
      if (peakDuration < MINUTES_PER_DAY) {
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
        offPeakStart = formatTime(offPeakStartMin)
        offPeakEnd = formatTime(offPeakEndMin)
      } else if (offTextStart !== '' || offTextEnd !== '') {
        throw ruleError(index, 'off-peak bounds must be blank when peak covers the whole day')
      }
    } else if (trimField(raw.offPeakStart) !== '' || trimField(raw.offPeakEnd) !== '') {
      throw ruleError(index, 'off-peak bounds are derived for windows rules and cannot be set explicitly')
    }

    const first = windows[0]
    rules.push({
      index,
      provider,
      model,
      active: true,
      windows,
      weekdays,
      holidays,
      peakStart: first.start,
      peakEnd: first.end,
      peakStartMin: first.startMin,
      peakEndMin: first.endMin,
      offPeakStart,
      offPeakEnd,
      offPeakStartMin: offPeakStartMin === undefined ? undefined : offPeakStartMin,
      offPeakEndMin: offPeakEndMin === undefined ? undefined : offPeakEndMin,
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

/** Windows of a normalized or hand-built legacy rule. */
function windowsOf(rule) {
  if (Array.isArray(rule?.windows)) return rule.windows
  if (rule?.peakStartMin !== undefined && rule?.peakEndMin !== undefined) {
    return [{
      start: rule.peakStart,
      end: rule.peakEnd,
      startMin: rule.peakStartMin,
      endMin: rule.peakEndMin,
    }]
  }
  return []
}

function weekdaysOf(rule) {
  return Array.isArray(rule?.weekdays) && rule.weekdays.length > 0 ? rule.weekdays : ALL_WEEKDAYS
}

function holidaysOf(rule) {
  return Array.isArray(rule?.holidays) ? rule.holidays : []
}

function utcDateKey(date) {
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function isoWeekday(date) {
  const day = date.getUTCDay()
  return day === 0 ? 7 : day
}

/** True when the UTC calendar day of `now` is allowed by weekday and holiday masks. */
function dayAllowed(rule, now) {
  const date = new Date(now)
  if (!weekdaysOf(rule).includes(isoWeekday(date))) return false
  const holidays = holidaysOf(rule)
  return holidays.length === 0 || !holidays.includes(utcDateKey(date))
}

/** True when the rule exists, is active, and any peak window contains `now`. */
export function isPeakAt(rule, now) {
  if (rule === undefined || rule === null || rule.active !== true) return false
  if (!dayAllowed(rule, now)) return false
  const minute = utcMinutesOfDay(now)
  return windowsOf(rule).some((window) => {
    const start = window.startMin ?? parseTime(window.start)
    const end = window.endMin ?? parseTime(window.end)
    return start !== undefined && end !== undefined && inWindow(minute, start, end)
  })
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

function candidateBoundaries(rule, now) {
  const windows = windowsOf(rule)
  const minutes = new Set([0, MINUTES_PER_DAY])
  for (const window of windows) {
    const start = window.startMin ?? parseTime(window.start)
    const end = window.endMin ?? parseTime(window.end)
    if (start !== undefined) minutes.add(start)
    if (end !== undefined) minutes.add(end)
  }
  const boundaries = new Set()
  for (let dayOffset = 0; dayOffset <= MAX_SCAN_DAYS; dayOffset += 1) {
    for (const minute of minutes) {
      boundaries.add(utcBoundary(now, dayOffset, minute))
    }
  }
  return [...boundaries].filter((timestamp) => timestamp > now).sort((a, b) => a - b)
}

/**
 * Find the first future boundary where peak state changes (either direction)
 * for an active rule, scanning through masked days and multi-day holidays.
 */
function nextTransition(rule, now, predicate) {
  if (rule?.active !== true) return undefined
  for (const timestamp of candidateBoundaries(rule, now)) {
    const before = isPeakAt(rule, timestamp - 1)
    const after = isPeakAt(rule, timestamp)
    if (before !== after && predicate(before, after)) return timestamp
  }
  return undefined
}

/** Timestamp (ms) of the next peak start or peak end for an active rule. */
export function nextPeakChange(rule, now) {
  return nextTransition(rule, now, () => true)
}

/** Timestamp (ms) of the end of the current or next peak window. */
export function nextPeakEnd(rule, now) {
  return nextTransition(rule, now, (before, after) => before && !after)
}

/** Format a weekday mask as e.g. "Mon-Fri" (empty for all seven days). */
export function formatWeekdays(weekdays) {
  const days = Array.isArray(weekdays) && weekdays.length > 0 ? [...weekdays].sort((a, b) => a - b) : [...ALL_WEEKDAYS]
  if (days.length === 7) return ''
  const parts = []
  let start
  let previous
  for (const day of days) {
    if (start === undefined) {
      start = day
      previous = day
      continue
    }
    if (day === previous + 1) {
      previous = day
      continue
    }
    parts.push(start === previous ? WEEKDAY_NAMES[start - 1] : `${WEEKDAY_NAMES[start - 1]}-${WEEKDAY_NAMES[previous - 1]}`)
    start = day
    previous = day
  }
  if (start !== undefined) {
    parts.push(start === previous ? WEEKDAY_NAMES[start - 1] : `${WEEKDAY_NAMES[start - 1]}-${WEEKDAY_NAMES[previous - 1]}`)
  }
  return parts.join(', ')
}

/** Public, JSON-safe view of a normalized rule. */
export function describeRule(rule) {
  const active = rule?.active === true
  const windows = (active ? windowsOf(rule) : []).map((window) => ({
    start: window.start ?? formatTime(window.startMin),
    end: window.end ?? formatTime(window.endMin),
  }))
  return {
    provider: rule.provider || null,
    model: rule.model || null,
    active,
    windows,
    weekdays: [...weekdaysOf(rule)],
    holidays: [...holidaysOf(rule)],
    peakStart: rule.peakStart ?? null,
    peakEnd: rule.peakEnd ?? null,
    offPeakStart: rule.offPeakStart ?? null,
    offPeakEnd: rule.offPeakEnd ?? null,
  }
}
