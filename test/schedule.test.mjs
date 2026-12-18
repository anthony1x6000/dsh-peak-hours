import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  describeRule,
  formatTime,
  isPeakAt,
  nextPeakChange,
  nextPeakEnd,
  normalizeRules,
  parseTime,
  resolveRule,
  utcMinutesOfDay,
} from '../lib/schedule.js'
import { DEEPSEEK_PRESET, getPreset, presetRule } from '../lib/presets.js'

const at = (iso) => Date.parse(iso)
const route = (provider, model) => ({ provider, model })
const rule = (extra = {}) => ({ provider: 'p', model: 'm', peakStart: '09:00', peakEnd: '17:00', ...extra })

describe('clock parsing', () => {
  it('accepts 1-2 digit hours, padded minutes, surrounding whitespace, and 24:00', () => {
    assert.equal(parseTime('09:30'), 570)
    assert.equal(parseTime('9:05'), 545)
    assert.equal(parseTime(' 09:00 '), 540)
    assert.equal(parseTime('24:00'), 1440)
  })

  it('rejects malformed and out-of-range times', () => {
    for (const value of ['24:01', '25:00', '09:60', '09:5', '9', 'ab', '09:00:00', '', undefined]) {
      assert.equal(parseTime(value), undefined, String(value))
    }
  })

  it('renders UTC minutes and reads the UTC minute of day', () => {
    assert.equal(formatTime(0), '00:00')
    assert.equal(formatTime(570), '09:30')
    assert.equal(formatTime(1440), '24:00')
    assert.equal(utcMinutesOfDay(at('2026-01-01T10:15:00Z')), 615)
  })
})

describe('rule normalization', () => {
  it('normalizes a same-day peak and derives the complement', () => {
    const [normalized] = normalizeRules([rule()])
    assert.equal(normalized.provider, 'p')
    assert.equal(normalized.model, 'm')
    assert.equal(normalized.active, true)
    assert.equal(normalized.peakStart, '09:00')
    assert.equal(normalized.peakEnd, '17:00')
    assert.equal(normalized.offPeakStart, '17:00')
    assert.equal(normalized.offPeakEnd, '09:00')
  })

  it('accepts an exact explicit complement and normalizes its spelling', () => {
    const [normalized] = normalizeRules([rule({ offPeakStart: '17:00', offPeakEnd: '9:00' })])
    assert.equal(normalized.offPeakStart, '17:00')
    assert.equal(normalized.offPeakEnd, '09:00')
  })

  it('supports overnight peaks and derives their overnight complement', () => {
    const [normalized] = normalizeRules([rule({ peakStart: '22:00', peakEnd: '06:00' })])
    assert.equal(normalized.peakStart, '22:00')
    assert.equal(normalized.peakEnd, '06:00')
    assert.equal(normalized.offPeakStart, '06:00')
    assert.equal(normalized.offPeakEnd, '22:00')
  })

  it('supports a full-day peak with blank off-peak fields', () => {
    const [normalized] = normalizeRules([rule({ peakStart: '00:00', peakEnd: '24:00' })])
    assert.equal(normalized.active, true)
    assert.equal(normalized.peakEnd, '24:00')
    assert.equal(normalized.offPeakStart, undefined)
    assert.equal(normalized.offPeakEnd, undefined)
  })

  it('keeps a rule with both peak bounds blank as inactive', () => {
    const [normalized] = normalizeRules([{ provider: 'p', peakStart: '', peakEnd: '' }])
    assert.equal(normalized.active, false)
    assert.equal(isPeakAt(normalized, at('2026-01-01T10:00:00Z')), false)
    assert.equal(nextPeakChange(normalized, at('2026-01-01T10:00:00Z')), undefined)
  })

  it('rejects a rule with no selector', () => {
    assert.throws(() => normalizeRules([{ peakStart: '09:00', peakEnd: '17:00' }]), /provider or model/)
  })

  it('rejects duplicate selector keys after trimming', () => {
    assert.throws(
      () => normalizeRules([rule(), { provider: ' p ', model: ' m ', peakStart: '10:00', peakEnd: '11:00' }]),
      /duplicates/,
    )
  })

  it('rejects half-specified peak and off-peak pairs', () => {
    assert.throws(() => normalizeRules([{ provider: 'p', peakStart: '09:00' }]), /set together/)
    assert.throws(() => normalizeRules([rule({ offPeakStart: '17:00' })]), /set together/)
    assert.throws(() => normalizeRules([rule({ offPeakEnd: '09:00' })]), /set together/)
  })

  it('rejects off-peak bounds on a rule with no peak window', () => {
    assert.throws(
      () => normalizeRules([{ provider: 'p', offPeakStart: '17:00', offPeakEnd: '09:00' }]),
      /need a peak window/,
    )
  })

  it('rejects malformed and equal peak bounds, including 24:00 as a start', () => {
    assert.throws(() => normalizeRules([rule({ peakStart: '9' })]), /peakStart/)
    assert.throws(() => normalizeRules([rule({ peakEnd: '25:00' })]), /peakEnd/)
    assert.throws(() => normalizeRules([rule({ peakStart: '24:00' })]), /peakStart/)
    assert.throws(() => normalizeRules([rule({ peakStart: '10:00', peakEnd: '10:00' })]), /must differ/)
  })

  it('rejects an off-peak window that is not the exact complement', () => {
    assert.throws(
      () => normalizeRules([rule({ offPeakStart: '17:00', offPeakEnd: '08:00' })]),
      /exact complement/,
    )
    assert.throws(
      () => normalizeRules([rule({ offPeakStart: '16:00', offPeakEnd: '09:00' })]),
      /exact complement/,
    )
  })

  it('rejects explicit off-peak fields when peak covers the whole day', () => {
    assert.throws(
      () => normalizeRules([rule({ peakStart: '00:00', peakEnd: '24:00', offPeakStart: '00:00', offPeakEnd: '00:00' })]),
      /whole day/,
    )
  })

  it('rejects non-array and non-object rules', () => {
    assert.throws(() => normalizeRules('nope'), /array/)
    assert.throws(() => normalizeRules([null]), /object/)
    assert.throws(() => normalizeRules([[]]), /object/)
  })
})

describe('matching', () => {
  const rules = normalizeRules([
    { provider: 'p', peakStart: '01:00', peakEnd: '02:00' },
    { model: 'm', peakStart: '03:00', peakEnd: '04:00' },
    { provider: 'p', model: 'm', peakStart: '05:00', peakEnd: '06:00' },
  ])

  it('prefers provider+model over model over provider', () => {
    assert.equal(resolveRule(rules, route('p', 'm')).peakStart, '05:00')
    assert.equal(resolveRule(rules, route('p', 'other')).peakStart, '01:00')
    assert.equal(resolveRule(rules, route('other', 'm')).peakStart, '03:00')
    assert.equal(resolveRule(rules, route('other', 'other')), undefined)
  })

  it('lets a more specific inactive rule override a broader active one', () => {
    const specific = normalizeRules([
      { provider: 'p', peakStart: '01:00', peakEnd: '02:00' },
      { provider: 'p', model: 'm', peakStart: '', peakEnd: '' },
    ])
    const selected = resolveRule(specific, route('p', 'm'))
    assert.equal(selected.active, false)
    assert.equal(isPeakAt(selected, at('2026-01-01T01:30:00Z')), false)
  })
})

describe('peak windows', () => {
  const [sameDay] = normalizeRules([rule()])
  const [overnight] = normalizeRules([rule({ peakStart: '22:00', peakEnd: '06:00' })])
  const [allDay] = normalizeRules([rule({ peakStart: '00:00', peakEnd: '24:00' })])

  it('is inclusive at start and exclusive at end', () => {
    assert.equal(isPeakAt(sameDay, at('2026-01-01T08:59:59Z')), false)
    assert.equal(isPeakAt(sameDay, at('2026-01-01T09:00:00Z')), true)
    assert.equal(isPeakAt(sameDay, at('2026-01-01T16:59:59Z')), true)
    assert.equal(isPeakAt(sameDay, at('2026-01-01T17:00:00Z')), false)
  })

  it('handles windows wrapping past midnight', () => {
    assert.equal(isPeakAt(overnight, at('2026-01-01T21:59:59Z')), false)
    assert.equal(isPeakAt(overnight, at('2026-01-01T22:00:00Z')), true)
    assert.equal(isPeakAt(overnight, at('2026-01-02T00:00:00Z')), true)
    assert.equal(isPeakAt(overnight, at('2026-01-02T05:59:59Z')), true)
    assert.equal(isPeakAt(overnight, at('2026-01-02T06:00:00Z')), false)
  })

  it('handles a full-day window', () => {
    assert.equal(isPeakAt(allDay, at('2026-01-01T00:00:00Z')), true)
    assert.equal(isPeakAt(allDay, at('2026-01-01T23:59:59Z')), true)
  })
})

describe('boundaries', () => {
  const [sameDay] = normalizeRules([rule()])
  const [overnight] = normalizeRules([rule({ peakStart: '22:00', peakEnd: '06:00' })])
  const [allDay] = normalizeRules([rule({ peakStart: '00:00', peakEnd: '24:00' })])

  it('finds the next peak change in the current or next day', () => {
    assert.equal(nextPeakChange(sameDay, at('2026-01-01T08:00:00Z')), at('2026-01-01T09:00:00Z'))
    assert.equal(nextPeakChange(sameDay, at('2026-01-01T09:30:00Z')), at('2026-01-01T17:00:00Z'))
    assert.equal(nextPeakChange(sameDay, at('2026-01-01T17:00:00Z')), at('2026-01-02T09:00:00Z'))
    assert.equal(nextPeakChange(sameDay, at('2026-01-01T18:00:00Z')), at('2026-01-02T09:00:00Z'))
  })

  it('finds the next peak change for overnight windows', () => {
    assert.equal(nextPeakChange(overnight, at('2026-01-01T23:00:00Z')), at('2026-01-02T06:00:00Z'))
    assert.equal(nextPeakChange(overnight, at('2026-01-02T03:00:00Z')), at('2026-01-02T06:00:00Z'))
    assert.equal(nextPeakChange(overnight, at('2026-01-02T06:00:00Z')), at('2026-01-02T22:00:00Z'))
    assert.equal(nextPeakChange(overnight, at('2026-01-02T07:00:00Z')), at('2026-01-02T22:00:00Z'))
  })

  it('finds the end of the current or next peak window', () => {
    assert.equal(nextPeakEnd(sameDay, at('2026-01-01T10:00:00Z')), at('2026-01-01T17:00:00Z'))
    assert.equal(nextPeakEnd(sameDay, at('2026-01-01T18:00:00Z')), at('2026-01-02T17:00:00Z'))
    assert.equal(nextPeakEnd(overnight, at('2026-01-01T23:00:00Z')), at('2026-01-02T06:00:00Z'))
    assert.equal(nextPeakEnd(overnight, at('2026-01-02T03:00:00Z')), at('2026-01-02T06:00:00Z'))
    assert.equal(nextPeakEnd(overnight, at('2026-01-02T07:00:00Z')), at('2026-01-03T06:00:00Z'))
  })

  it('has no boundary for a full-day window', () => {
    assert.equal(nextPeakChange(allDay, at('2026-01-01T10:00:00Z')), undefined)
    assert.equal(nextPeakEnd(allDay, at('2026-01-01T10:00:00Z')), undefined)
  })
})

const multiRule = (extra = {}) => ({
  provider: 'p',
  model: 'm',
  windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
  weekdays: [1, 2, 3, 4, 5],
  holidays: ['2026-01-01'],
  ...extra,
})

describe('multiple peak windows', () => {
  it('normalizes windows, weekdays, and holiday dates into a canonical rule', () => {
    const [normalized] = normalizeRules([multiRule({
      provider: ' p ',
      model: ' m ',
      weekdays: [5, 1, 1],
      holidays: ['2026-01-02', ' 2026-01-01 ', '2026-01-02'],
    })])
    assert.equal(normalized.provider, 'p')
    assert.equal(normalized.model, 'm')
    assert.equal(normalized.active, true)
    assert.deepEqual(normalized.windows.map((window) => [window.start, window.end]), [
      ['01:00', '04:00'],
      ['06:00', '10:00'],
    ])
    assert.equal(normalized.peakStart, '01:00')
    assert.equal(normalized.peakEnd, '04:00')
    assert.deepEqual(normalized.weekdays, [1, 5])
    assert.deepEqual(normalized.holidays, ['2026-01-01', '2026-01-02'])
  })

  it('keeps legacy single-window fields working and exposes them as one window', () => {
    const [normalized] = normalizeRules([rule({ windows: [], weekdays: [], holidays: [] })])
    assert.equal(normalized.active, true)
    assert.deepEqual(normalized.windows.map((window) => [window.start, window.end]), [['09:00', '17:00']])
    assert.deepEqual(normalized.weekdays, [1, 2, 3, 4, 5, 6, 7])
    assert.deepEqual(normalized.holidays, [])
    assert.equal(normalized.offPeakStart, '17:00')
    assert.equal(normalized.offPeakEnd, '09:00')
  })

  it('treats an empty windows array as no peak windows for an inactive rule', () => {
    const [normalized] = normalizeRules([{ provider: 'p', windows: [], weekdays: [], holidays: [] }])
    assert.equal(normalized.active, false)
    assert.deepEqual(normalized.windows, [])
    assert.deepEqual(normalized.weekdays, [1, 2, 3, 4, 5, 6, 7])
  })

  it('rejects mixing windows with peakStart/peakEnd and rejects off-peak fields with windows', () => {
    assert.throws(
      () => normalizeRules([{ provider: 'p', windows: [{ start: '01:00', end: '04:00' }], peakStart: '09:00', peakEnd: '17:00' }]),
      /not both|both/,
    )
    assert.throws(
      () => normalizeRules([multiRule({ offPeakStart: '04:00', offPeakEnd: '01:00' })]),
      /off-peak|derived/,
    )
  })

  it('rejects malformed windows, weekdays, and holidays', () => {
    assert.throws(() => normalizeRules([{ provider: 'p', windows: 'nope' }]), /windows/)
    assert.throws(() => normalizeRules([{ provider: 'p', windows: [null] }]), /windows/)
    assert.throws(
      () => normalizeRules([{ provider: 'p', windows: [{ start: '01:00' }] }]),
      /set together/,
    )
    assert.throws(
      () => normalizeRules([{ provider: 'p', windows: [{ start: '01:00', end: '01:00' }] }]),
      /must differ/,
    )
    assert.throws(
      () => normalizeRules([{ provider: 'p', windows: [{ start: '24:00', end: '04:00' }] }]),
      /peakStart/,
    )
    assert.throws(() => normalizeRules([multiRule({ weekdays: 'mon' })]), /weekdays/)
    assert.throws(() => normalizeRules([multiRule({ weekdays: [0] })]), /weekdays/)
    assert.throws(() => normalizeRules([multiRule({ weekdays: [8] })]), /weekdays/)
    assert.throws(() => normalizeRules([multiRule({ holidays: ['2026-02-30'] })]), /holidays/)
    assert.throws(() => normalizeRules([multiRule({ holidays: ['01-01-2026'] })]), /holidays/)
    assert.throws(() => normalizeRules([multiRule({ holidays: '2026-01-01' })]), /holidays/)
  })

  it('matches any window on allowed weekdays and excludes holidays in full', () => {
    const [normalized] = normalizeRules([multiRule({
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    })])
    assert.equal(isPeakAt(normalized, at('2026-01-05T00:59:59Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-05T01:00:00Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-01-05T03:59:59Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-01-05T04:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-05T05:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-05T06:00:00Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-01-05T09:59:59Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-01-05T10:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-10T01:30:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-11T07:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-01T01:30:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-02T02:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-05T01:30:00Z')), true)
  })

  it('applies weekday and holiday filters to the UTC day of each instant, including overnight tails', () => {
    const [fridayNights] = normalizeRules([{
      provider: 'p',
      windows: [{ start: '22:00', end: '06:00' }],
      weekdays: [5],
    }])
    assert.equal(isPeakAt(fridayNights, at('2026-01-09T23:00:00Z')), true)
    assert.equal(isPeakAt(fridayNights, at('2026-01-09T02:00:00Z')), true)
    assert.equal(isPeakAt(fridayNights, at('2026-01-10T02:00:00Z')), false)
    assert.equal(isPeakAt(fridayNights, at('2026-01-10T23:00:00Z')), false)

    const [holidayOvernight] = normalizeRules([{
      provider: 'p',
      windows: [{ start: '22:00', end: '06:00' }],
      holidays: ['2026-01-05'],
    }])
    assert.equal(isPeakAt(holidayOvernight, at('2026-01-05T02:00:00Z')), false)
    assert.equal(isPeakAt(holidayOvernight, at('2026-01-05T23:00:00Z')), false)
    assert.equal(isPeakAt(holidayOvernight, at('2026-01-06T02:00:00Z')), true)
  })
})

describe('multiple-window boundaries', () => {
  const [multi] = normalizeRules([multiRule()])

  it('walks from one window to the next through the gap', () => {
    assert.equal(nextPeakChange(multi, at('2026-01-05T00:00:00Z')), at('2026-01-05T01:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-05T01:30:00Z')), at('2026-01-05T04:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-05T04:00:00Z')), at('2026-01-05T06:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-05T04:30:00Z')), at('2026-01-05T06:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-05T06:00:00Z')), at('2026-01-05T10:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-05T10:00:00Z')), at('2026-01-06T01:00:00Z'))
  })

  it('skips weekends and holidays, including multi-day holiday blocks', () => {
    assert.equal(nextPeakChange(multi, at('2026-01-09T10:00:00Z')), at('2026-01-12T01:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-10T12:00:00Z')), at('2026-01-12T01:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-01T00:00:00Z')), at('2026-01-02T01:00:00Z'))
    assert.equal(nextPeakChange(multi, at('2026-01-02T10:00:00Z')), at('2026-01-05T01:00:00Z'))
  })

  it('uses the weekday filter at midnight for overnight windows', () => {
    const [fridayNights] = normalizeRules([{
      provider: 'p',
      windows: [{ start: '22:00', end: '06:00' }],
      weekdays: [5],
    }])
    assert.equal(nextPeakChange(fridayNights, at('2026-01-09T12:00:00Z')), at('2026-01-09T22:00:00Z'))
    assert.equal(nextPeakChange(fridayNights, at('2026-01-09T23:00:00Z')), at('2026-01-10T00:00:00Z'))
    assert.equal(nextPeakChange(fridayNights, at('2026-01-10T00:00:00Z')), at('2026-01-16T00:00:00Z'))
  })

  it('finds the end of the current or next active window', () => {
    assert.equal(nextPeakEnd(multi, at('2026-01-05T02:00:00Z')), at('2026-01-05T04:00:00Z'))
    assert.equal(nextPeakEnd(multi, at('2026-01-05T04:30:00Z')), at('2026-01-05T10:00:00Z'))
    assert.equal(nextPeakEnd(multi, at('2026-01-05T08:00:00Z')), at('2026-01-05T10:00:00Z'))
    assert.equal(nextPeakEnd(multi, at('2026-01-05T11:00:00Z')), at('2026-01-06T04:00:00Z'))
    assert.equal(nextPeakEnd(multi, at('2026-01-09T10:30:00Z')), at('2026-01-12T04:00:00Z'))
    assert.equal(nextPeakEnd(multi, at('2026-01-01T12:00:00Z')), at('2026-01-02T04:00:00Z'))
  })

  it('gives a boundary to a full-day window restricted to weekdays', () => {
    const [weekdaysOnly] = normalizeRules([{
      provider: 'p',
      windows: [{ start: '00:00', end: '24:00' }],
      weekdays: [1],
    }])
    assert.equal(isPeakAt(weekdaysOnly, at('2026-01-05T12:00:00Z')), true)
    assert.equal(isPeakAt(weekdaysOnly, at('2026-01-06T00:00:00Z')), false)
    assert.equal(nextPeakChange(weekdaysOnly, at('2026-01-05T12:00:00Z')), at('2026-01-06T00:00:00Z'))
    assert.equal(nextPeakEnd(weekdaysOnly, at('2026-01-05T12:00:00Z')), at('2026-01-06T00:00:00Z'))
  })

  it('describes multi-window rules with windows, weekdays, and holidays', () => {
    const [normalized] = normalizeRules([multiRule()])
    assert.deepEqual(describeRule(normalized), {
      provider: 'p',
      model: 'm',
      active: true,
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
      peakStart: '01:00',
      peakEnd: '04:00',
      offPeakStart: null,
      offPeakEnd: null,
    })
  })
})

describe('DeepSeek preset', () => {
  it('carries both peak windows, Monday-Friday, and the Chinese public holiday dates', () => {
    assert.equal(DEEPSEEK_PRESET.id, 'deepseek')
    assert.deepEqual(DEEPSEEK_PRESET.windows, [
      { start: '01:00', end: '04:00' },
      { start: '06:00', end: '10:00' },
    ])
    assert.deepEqual(DEEPSEEK_PRESET.weekdays, [1, 2, 3, 4, 5])
    assert.ok(DEEPSEEK_PRESET.holidays.includes('2026-01-01'))
    assert.ok(DEEPSEEK_PRESET.holidays.includes('2026-02-16'))
    assert.ok(DEEPSEEK_PRESET.holidays.includes('2027-10-07'))
    assert.equal(new Set(DEEPSEEK_PRESET.holidays).size, DEEPSEEK_PRESET.holidays.length)
    assert.deepEqual([...DEEPSEEK_PRESET.holidays].sort(), DEEPSEEK_PRESET.holidays)
    assert.equal(getPreset('deepseek'), DEEPSEEK_PRESET)
    assert.equal(getPreset('unknown'), undefined)
  })

  it('builds a rule for a selector that the normalizer accepts', () => {
    const built = presetRule('deepseek', { provider: 'opencode-go', model: 'deepseek-v4.1-flash' })
    assert.equal(built.provider, 'opencode-go')
    assert.equal(built.model, 'deepseek-v4.1-flash')
    assert.deepEqual(built.windows, DEEPSEEK_PRESET.windows)
    assert.deepEqual(built.weekdays, DEEPSEEK_PRESET.weekdays)
    assert.deepEqual(built.holidays, DEEPSEEK_PRESET.holidays)
    const [normalized] = normalizeRules([built])
    assert.equal(normalized.active, true)
    assert.deepEqual(normalized.windows.map((window) => [window.start, window.end]), [
      ['01:00', '04:00'],
      ['06:00', '10:00'],
    ])
  })

  it('excludes Chinese holidays and weekends across 2026 and 2027', () => {
    const [normalized] = normalizeRules([presetRule('deepseek', { provider: 'p', model: 'm' })])
    assert.equal(isPeakAt(normalized, at('2026-01-05T01:30:00Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-01-05T04:30:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-01-05T06:30:00Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-02-13T02:00:00Z')), true)
    assert.equal(isPeakAt(normalized, at('2026-02-16T02:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2026-02-24T02:00:00Z')), true)
    assert.equal(nextPeakChange(normalized, at('2026-02-13T10:00:00Z')), at('2026-02-24T01:00:00Z'))
    assert.equal(isPeakAt(normalized, at('2027-06-09T02:00:00Z')), false)
    assert.equal(isPeakAt(normalized, at('2027-06-10T02:00:00Z')), true)
  })
})
