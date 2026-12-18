/**
 * Same-origin API for the sidebar toggle.
 *
 * The Web client reads `/api/peak-hours/status`, posts
 * `/api/peak-hours/toggle`, and edits rules through
 * `/api/peak-hours/schedule`. All stay anonymous at the route layer and
 * enforce the same-origin fence in the handler, matching the other host routes
 * in this family.
 */

import { describeRule, formatTime, nextPeakChange, utcMinutesOfDay } from './schedule.js'

export const PEAK_HOURS_API_PREFIX = '/api/peak-hours'
const MAX_BODY_BYTES = 4 * 1024

function writeJson(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  })
  response.end(body)
}

function sameOrigin(request) {
  const host = request.headers.host
  if (typeof host !== 'string' || host === '') return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return new URL(origin).host === new URL(`http://${host}`).host
  } catch {
    return false
  }
}

function drain(request) {
  return new Promise((resolve, reject) => {
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        const error = new Error('body too large')
        error.statusCode = 413
        reject(error)
        request.destroy()
      }
    })
    request.on('end', resolve)
    request.on('error', reject)
  })
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        const error = new Error('body too large')
        error.statusCode = 413
        reject(error)
        request.destroy()
        return
      }
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    })
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        const value = JSON.parse(text)
        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
          const error = new Error('request body must be a JSON object')
          error.statusCode = 400
          reject(error)
          return
        }
        resolve(value)
      } catch {
        const error = new Error('invalid JSON body')
        error.statusCode = 400
        reject(error)
      }
    })
    request.on('error', reject)
  })
}

function errorStatus(error) {
  const code = error !== null && typeof error === 'object' ? error.statusCode : undefined
  return Number.isInteger(code) && code >= 400 && code < 600 ? code : 500
}

/**
 * Build the route table. `handlers.status()` returns the JSON payload;
 * `handlers.toggle()` flips the persisted enabled flag and returns the new
 * payload; `handlers.schedule(payload)` upserts or removes one rule and
 * returns the new payload.
 */
export function makeRoutes(handlers) {
  return [
    {
      kind: 'exact',
      path: `${PEAK_HOURS_API_PREFIX}/status`,
      auth: 'anonymous',
      handler: (request, response) => {
        if (request.method !== 'GET' || !sameOrigin(request)) {
          writeJson(response, 403, { error: 'forbidden' })
          return
        }
        writeJson(response, 200, handlers.status())
      },
    },
    {
      kind: 'exact',
      path: `${PEAK_HOURS_API_PREFIX}/toggle`,
      auth: 'anonymous',
      handler: async (request, response) => {
        if (request.method !== 'POST' || !sameOrigin(request)) {
          writeJson(response, 403, { error: 'forbidden' })
          return
        }
        try {
          await drain(request)
          writeJson(response, 200, await handlers.toggle())
        } catch (error) {
          writeJson(response, 500, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      },
    },
    {
      kind: 'exact',
      path: `${PEAK_HOURS_API_PREFIX}/schedule`,
      auth: 'anonymous',
      handler: async (request, response) => {
        if (request.method !== 'POST' || !sameOrigin(request)) {
          writeJson(response, 403, { error: 'forbidden' })
          return
        }
        try {
          const payload = await readJson(request)
          writeJson(response, 200, await handlers.schedule(payload))
        } catch (error) {
          writeJson(response, errorStatus(error), {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      },
    },
  ]
}

/** JSON-safe status payload from the current gate, schedule, and config. */
export function buildStatus({
  enabled,
  rules,
  now,
  held,
  pendingResumes,
}) {
  let nextChangeAt
  if (enabled) {
    for (const rule of rules) {
      const at = nextPeakChange(rule, now)
      if (at !== undefined && (nextChangeAt === undefined || at < nextChangeAt)) nextChangeAt = at
    }
  }
  return {
    enabled,
    now,
    utcTime: formatTime(utcMinutesOfDay(now)),
    held,
    pendingResumes,
    nextChange: nextChangeAt === undefined ? null : new Date(nextChangeAt).toISOString(),
    rules: rules.map(describeRule),
  }
}
