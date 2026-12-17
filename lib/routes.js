/**
 * Same-origin API for the sidebar toggle.
 *
 * The Web client reads `/api/peak-hours/status` and posts
 * `/api/peak-hours/toggle`. Both stay anonymous at the route layer and enforce
 * the same-origin fence in the handler, matching the other host routes in this
 * family.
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
        reject(new Error('body too large'))
        request.destroy()
      }
    })
    request.on('end', resolve)
    request.on('error', reject)
  })
}

/**
 * Build the route table. `handlers.status()` returns the JSON payload;
 * `handlers.toggle()` flips the persisted enabled flag and returns the new
 * payload.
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
