import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildStatus, makeRoutes } from '../lib/routes.js'
import { normalizeRules } from '../lib/schedule.js'
import { makeRequest, makeResponse } from './helpers.mjs'

const at = (iso) => Date.parse(iso)

async function call(route, request) {
  const response = makeResponse()
  await route.handler(request, response)
  return response
}

describe('routes', () => {
  it('advertises three exact anonymous paths', () => {
    const routes = makeRoutes({ status: () => ({}), toggle: async () => ({}), schedule: async () => ({}) })
    assert.deepEqual(routes.map((route) => [route.kind, route.path, route.auth]), [
      ['exact', '/api/peak-hours/status', 'anonymous'],
      ['exact', '/api/peak-hours/toggle', 'anonymous'],
      ['exact', '/api/peak-hours/schedule', 'anonymous'],
    ])
  })

  it('serves status to a same-origin GET with no-store JSON', async () => {
    const routes = makeRoutes({ status: () => ({ ok: true, enabled: true }), toggle: async () => ({}) })
    const response = await call(routes[0], makeRequest('GET'))
    assert.equal(response.status, 200)
    assert.match(response.headers['content-type'], /application\/json/)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.deepEqual(JSON.parse(response.body), { ok: true, enabled: true })
  })

  it('rejects cross-site and mismatched-origin status reads', async () => {
    const routes = makeRoutes({ status: () => ({}), toggle: async () => ({}) })
    for (const headers of [
      { 'sec-fetch-site': 'cross-site' },
      { origin: 'https://evil.example' },
      { host: '' },
    ]) {
      const response = await call(routes[0], makeRequest('GET', headers))
      assert.equal(response.status, 403, JSON.stringify(headers))
    }
  })

  it('rejects a missing Host header', async () => {
    const routes = makeRoutes({ status: () => ({}), toggle: async () => ({}) })
    const request = makeRequest('GET')
    delete request.headers.host
    const response = await call(routes[0], request)
    assert.equal(response.status, 403)
  })

  it('allows the same origin and a missing Origin header', async () => {
    const routes = makeRoutes({ status: () => ({ ok: true }), toggle: async () => ({}) })
    const sameOrigin = await call(routes[0], makeRequest('GET', { origin: 'http://127.0.0.1:3080' }))
    assert.equal(sameOrigin.status, 200)
    const noOrigin = await call(routes[0], makeRequest('GET'))
    assert.equal(noOrigin.status, 200)
  })

  it('rejects non-GET status requests and non-POST toggles', async () => {
    const routes = makeRoutes({ status: () => ({}), toggle: async () => ({}) })
    assert.equal((await call(routes[0], makeRequest('POST'))).status, 403)
    assert.equal((await call(routes[1], makeRequest('GET'))).status, 403)
  })

  it('toggles and drains a bounded POST body', async () => {
    let toggles = 0
    const routes = makeRoutes({
      status: () => ({}),
      toggle: async () => {
        toggles += 1
        return { ok: true, enabled: false }
      },
    })
    const response = await call(routes[1], makeRequest('POST', {}, '{}'))
    assert.equal(response.status, 200)
    assert.equal(toggles, 1)
    assert.deepEqual(JSON.parse(response.body), { ok: true, enabled: false })
  })

  it('does not toggle for a cross-site POST', async () => {
    let toggles = 0
    const routes = makeRoutes({
      status: () => ({}),
      toggle: async () => {
        toggles += 1
        return { ok: true }
      },
    })
    const response = await call(routes[1], makeRequest('POST', { 'sec-fetch-site': 'cross-site' }, '{}'))
    assert.equal(response.status, 403)
    assert.equal(toggles, 0)
  })

  it('reports a toggle failure as JSON without throwing', async () => {
    const routes = makeRoutes({
      status: () => ({}),
      toggle: async () => {
        throw new Error('cannot save')
      },
    })
    const response = await call(routes[1], makeRequest('POST', {}, '{}'))
    assert.equal(response.status, 500)
    assert.deepEqual(JSON.parse(response.body), { ok: false, error: 'cannot save' })
  })

  it('passes a parsed schedule body to the schedule handler', async () => {
    const received = []
    const routes = makeRoutes({
      status: () => ({}),
      toggle: async () => ({}),
      schedule: async (payload) => {
        received.push(payload)
        return { ok: true, enabled: true, rules: [] }
      },
    })
    const body = JSON.stringify({ action: 'set', provider: 'claude', model: '', peakStart: '09:00', peakEnd: '17:00' })
    const response = await call(routes[2], makeRequest('POST', {}, body))
    assert.equal(response.status, 200)
    assert.deepEqual(received, [{ action: 'set', provider: 'claude', model: '', peakStart: '09:00', peakEnd: '17:00' }])
    assert.deepEqual(JSON.parse(response.body), { ok: true, enabled: true, rules: [] })
  })

  it('rejects cross-site, non-POST, and malformed schedule requests', async () => {
    let calls = 0
    const routes = makeRoutes({
      status: () => ({}),
      toggle: async () => ({}),
      schedule: async () => {
        calls += 1
        return {}
      },
    })
    assert.equal((await call(routes[2], makeRequest('GET', {}, ''))).status, 403)
    assert.equal((await call(routes[2], makeRequest('POST', { 'sec-fetch-site': 'cross-site' }, '{}'))).status, 403)
    assert.equal((await call(routes[2], makeRequest('POST', { origin: 'https://evil.example' }, '{}'))).status, 403)
    const badJson = await call(routes[2], makeRequest('POST', {}, '{'))
    assert.equal(badJson.status, 400)
    assert.match(JSON.parse(badJson.body).error, /JSON/i)
    const notObject = await call(routes[2], makeRequest('POST', {}, '[]'))
    assert.equal(notObject.status, 400)
    assert.equal(calls, 0)
  })

  it('surfaces schedule handler validation and persistence failures as JSON', async () => {
    const invalid = makeRoutes({
      status: () => ({}),
      toggle: async () => ({}),
      schedule: async () => {
        const error = new Error('peakStart and peakEnd must differ')
        error.statusCode = 400
        throw error
      },
    })
    const invalidResponse = await call(invalid[2], makeRequest('POST', {}, '{}'))
    assert.equal(invalidResponse.status, 400)
    assert.deepEqual(JSON.parse(invalidResponse.body), {
      ok: false,
      error: 'peakStart and peakEnd must differ',
    })

    const failed = makeRoutes({
      status: () => ({}),
      toggle: async () => ({}),
      schedule: async () => {
        throw new Error('cannot save schedule')
      },
    })
    const failedResponse = await call(failed[2], makeRequest('POST', {}, '{}'))
    assert.equal(failedResponse.status, 500)
    assert.deepEqual(JSON.parse(failedResponse.body), {
      ok: false,
      error: 'cannot save schedule',
    })
  })
})

describe('status payload', () => {
  const rules = [
    {
      provider: 'p',
      model: 'm',
      active: true,
      peakStart: '09:00',
      peakEnd: '17:00',
      offPeakStart: '17:00',
      offPeakEnd: '09:00',
      peakStartMin: 540,
      peakEndMin: 1020,
    },
    {
      provider: 'q',
      model: 'n',
      active: false,
    },
  ]

  it('reports UTC time, held counts, the next boundary, and public rules', () => {
    const status = buildStatus({
      enabled: true,
      rules,
      now: at('2026-01-01T10:30:00Z'),
      held: 2,
      pendingResumes: 1,
    })
    assert.equal(status.enabled, true)
    assert.equal(status.utcTime, '10:30')
    assert.equal(status.held, 2)
    assert.equal(status.pendingResumes, 1)
    assert.equal(status.nextChange, '2026-01-01T17:00:00.000Z')
    assert.deepEqual(status.rules, [
      {
        provider: 'p',
        model: 'm',
        active: true,
        windows: [{ start: '09:00', end: '17:00' }],
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        holidays: [],
        peakStart: '09:00',
        peakEnd: '17:00',
        offPeakStart: '17:00',
        offPeakEnd: '09:00',
      },
      {
        provider: 'q',
        model: 'n',
        active: false,
        windows: [],
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        holidays: [],
        peakStart: null,
        peakEnd: null,
        offPeakStart: null,
        offPeakEnd: null,
      },
    ])
  })

  it('reports multi-window, weekday, and holiday schedules', () => {
    const rules = normalizeRules([{
      provider: 'deepseek',
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
    }])
    const status = buildStatus({
      enabled: true,
      rules,
      now: at('2026-01-05T04:30:00Z'),
      held: 0,
      pendingResumes: 0,
    })
    assert.equal(status.nextChange, '2026-01-05T06:00:00.000Z')
    assert.deepEqual(status.rules, [{
      provider: 'deepseek',
      model: null,
      active: true,
      windows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
      weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-01-01'],
      peakStart: '01:00',
      peakEnd: '04:00',
      offPeakStart: null,
      offPeakEnd: null,
    }])
  })

  it('reports no next boundary while disabled', () => {
    const status = buildStatus({
      enabled: false,
      rules,
      now: at('2026-01-01T10:30:00Z'),
      held: 0,
      pendingResumes: 0,
    })
    assert.equal(status.nextChange, null)
  })
})
