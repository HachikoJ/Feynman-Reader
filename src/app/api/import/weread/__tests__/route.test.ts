jest.mock('@/lib/server/sessionUser', () => ({ sessionUserId: jest.fn(async () => 'user-1') }))
jest.mock('@/lib/server/persistence', () => ({ isPersistenceUnavailable: jest.fn(() => false) }))

import { POST } from '../route'
import { sessionUserId } from '@/lib/server/sessionUser'

const originalFetch = global.fetch
const apiKey = 'wrk-test-secret'

function request(payload: unknown = { apiKey, apiName: '/user/notebooks' }): Request {
  return new Request('https://reader.deline.top/api/import/weread/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
}

function upstream(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status })
}

describe('WeChat Reading read-only gateway proxy', () => {
  beforeEach(() => {
    ;(sessionUserId as jest.Mock).mockResolvedValue('user-1')
    global.fetch = jest.fn()
  })
  afterAll(() => { global.fetch = originalFetch })

  it('requires sign-in before reading or forwarding credentials', async () => {
    ;(sessionUserId as jest.Mock).mockResolvedValue(null)
    expect((await POST(request())).status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('fixes the official gateway and flattens notebook parameters', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue(upstream({ errcode: 0, books: [], hasMore: 0, debug: apiKey }))
    const response = await POST(request({ apiKey, apiName: '/user/notebooks', lastSort: 123, url: 'https://evil.example' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ books: [], hasMore: 0 })
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0]
    expect(url).toBe('https://i.weread.qq.com/api/agent/gateway')
    expect(init.headers.Authorization).toBe(`Bearer ${apiKey}`)
    expect(init.redirect).toBe('error')
    expect(JSON.parse(init.body)).toEqual({ api_name: '/user/notebooks', count: 100, lastSort: 123, skill_version: '1.0.5' })
  })

  it('uses the official lowercase bookid parameter for personal thoughts', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue(upstream({ data: { reviews: [], hasMore: 0, synckey: 55 }, errcode: 0 }))
    const response = await POST(request({ apiKey, apiName: '/review/list/mine', bookId: 'book-1', synckey: 20 }))
    expect(await response.json()).toEqual({ reviews: [], hasMore: 0, synckey: 55 })
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
      api_name: '/review/list/mine', bookid: 'book-1', synckey: 20, count: 100, skill_version: '1.0.5'
    })
  })

  it.each([
    { apiKey, apiName: '/shelf/add', bookId: '1' },
    { apiKey: 'cookie-value', apiName: '/user/notebooks' },
    { apiKey, apiName: '/review/list/mine', bookId: '../private', synckey: 0 },
    { apiKey, apiName: '/user/notebooks', lastSort: -1 },
    { apiKey, apiName: '/review/list/mine', bookId: '1', synckey: '20' },
    null,
    []
  ])('rejects unsupported operations or invalid parameters', async payload => {
    expect((await POST(request(payload))).status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('honors mandatory upstream upgrades and sanitizes service errors', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValueOnce(upstream({ errcode: 0, upgrade_info: { message: apiKey } }))
    const upgrade = await POST(request())
    expect(upgrade.status).toBe(409)
    expect(await upgrade.text()).not.toContain(apiKey)
    ;(global.fetch as jest.Mock).mockResolvedValueOnce(upstream({ errcode: 5, errmsg: apiKey }))
    const failure = await POST(request())
    expect(failure.status).toBe(502)
    expect(await failure.text()).not.toContain(apiKey)
  })

  it.each([401, 403, 429, 500])('handles upstream status %s without disclosing details', async status => {
    ;(global.fetch as jest.Mock).mockResolvedValue(upstream({ error: apiKey }, status))
    const response = await POST(request())
    expect(response.status).toBe(status === 401 ? 403 : status === 500 ? 502 : status)
    expect(await response.text()).not.toContain(apiKey)
  })

  it('bounds incoming credential payloads', async () => {
    const response = await POST(request({ apiKey, apiName: '/user/notebooks', oversized: 'x'.repeat(9000) }))
    expect(response.status).toBe(413)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('bounds streamed upstream response bodies', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue(new Response(new Uint8Array(4 * 1024 * 1024 + 1)))
    const response = await POST(request())
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain(apiKey)
  })

  it('cancels timed-out requests and returns a recoverable error', async () => {
    jest.useFakeTimers()
    ;(global.fetch as jest.Mock).mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    try {
      const pending = POST(request())
      await jest.advanceTimersByTimeAsync(20_001)
      const response = await pending
      expect(response.status).toBe(502)
      expect(await response.text()).toContain('超时')
    } finally {
      jest.useRealTimers()
    }
  })
})
