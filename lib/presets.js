/**
 * Built-in schedule presets.
 *
 * The DeepSeek preset encodes the published API peak hours: 01:00-04:00 and
 * 06:00-10:00 UTC, Monday through Friday, excluding Chinese public holidays
 * (which are off-peak for the whole UTC day). Holiday dates come from the
 * official 2025-2027 State Council schedules; adjusted weekend workdays are
 * omitted because weekends are already off-peak.
 */

export const DEEPSEEK_PRESET = Object.freeze({
  id: 'deepseek',
  windows: Object.freeze([
    Object.freeze({ start: '01:00', end: '04:00' }),
    Object.freeze({ start: '06:00', end: '10:00' }),
  ]),
  weekdays: Object.freeze([1, 2, 3, 4, 5]),
  holidays: Object.freeze([
    // 2025
    '2025-01-01',
    '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31',
    '2025-02-01', '2025-02-02', '2025-02-03', '2025-02-04',
    '2025-04-04', '2025-04-05', '2025-04-06',
    '2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04', '2025-05-05',
    '2025-05-31', '2025-06-01', '2025-06-02',
    '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-04',
    '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08',
    // 2026
    '2026-01-01', '2026-01-02', '2026-01-03',
    '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
    '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
    '2026-04-04', '2026-04-05', '2026-04-06',
    '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
    '2026-06-19', '2026-06-20', '2026-06-21',
    '2026-09-25', '2026-09-26', '2026-09-27',
    '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
    '2026-10-05', '2026-10-06', '2026-10-07',
    // 2027
    '2027-01-01', '2027-01-02', '2027-01-03',
    '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
    '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
    '2027-04-03', '2027-04-04', '2027-04-05',
    '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
    '2027-06-09',
    '2027-09-15',
    '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04',
    '2027-10-05', '2027-10-06', '2027-10-07',
  ]),
})

const PRESETS = new Map([[DEEPSEEK_PRESET.id, DEEPSEEK_PRESET]])

/** Look up a preset by id, or undefined when unknown. */
export function getPreset(id) {
  return typeof id === 'string' ? PRESETS.get(id) : undefined
}

/**
 * Build a raw rule from a preset. Returns undefined for an unknown preset.
 * The caller supplies the selector; empty fields are omitted.
 */
export function presetRule(id, selector = {}) {
  const preset = getPreset(id)
  if (preset === undefined) return undefined
  const provider = typeof selector.provider === 'string' ? selector.provider.trim() : ''
  const model = typeof selector.model === 'string' ? selector.model.trim() : ''
  return {
    ...(provider === '' ? {} : { provider }),
    ...(model === '' ? {} : { model }),
    windows: preset.windows.map((window) => ({ ...window })),
    weekdays: [...preset.weekdays],
    holidays: [...preset.holidays],
  }
}
