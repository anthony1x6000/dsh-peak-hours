import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  formatTime,
  isPeakAt,
  nextPeakChange,
  nextPeakEnd,
  normalizeRules,
  parseTime,
  resolveRule,
  utcMinutesOfDay,
} from '../lib/schedule.js'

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
