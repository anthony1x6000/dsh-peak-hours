export function createClock(start) {
  let now = start
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
    timers: {
      set(fn, ms) {
        const id = nextId
        nextId += 1
        timers.set(id, { fn, at: now + Math.max(0, ms) })
        return id
      },
      clear(id) {
        timers.delete(id)
      },
    },
    advanceTo(time) {
      for (;;) {
        let next
        for (const [id, timer] of timers) {
          if (timer.at > time) continue
          if (next === undefined || timer.at < next.at) next = { id, ...timer }
        }
        if (next === undefined) break
        timers.delete(next.id)
        now = Math.max(now, next.at)
        next.fn()
      }
      now = Math.max(now, time)
    },
    advance(ms) {
      this.advanceTo(now + ms)
    },
    pending() {
      return [...timers.values()]
    },
  }
}

export async function flush(turns = 20) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

export function makeLogger() {
  const messages = []
  return {
    messages,
    info: (message) => messages.push(['info', message]),
    warn: (message) => messages.push(['warn', message]),
    error: (message) => messages.push(['error', message]),
  }
}

export function makeRequest(method, headers = {}, body = '') {
  const listeners = new Map()
  const request = {
    method,
    headers: { host: '127.0.0.1:3080', ...headers },
    on(type, fn) {
      const list = listeners.get(type) ?? []
      list.push(fn)
      listeners.set(type, list)
      return request
    },
    emit(type, value) {
      for (const fn of listeners.get(type) ?? []) fn(value)
    },
    destroy() {
      request.destroyed = true
    },
  }
  queueMicrotask(() => {
    if (body !== '') request.emit('data', Buffer.from(body))
    request.emit('end')
  })
  return request
}

export function makeResponse() {
  let resolveDone
  const done = new Promise((resolve) => { resolveDone = resolve })
  const response = {
    status: undefined,
    headers: undefined,
    body: '',
    done,
    writeHead(status, headers) {
      response.status = status
      response.headers = headers
    },
    end(body) {
      response.body += body ?? ''
      resolveDone(response)
    },
  }
  return response
}
