const findByUsername = jest.fn()
const findPasswordHashByUsername = jest.fn()
const createSession = jest.fn()

jest.mock('@/lib/server/persistence', () => ({
  getPersistence: jest.fn(() => ({ findByUsername, findPasswordHashByUsername, createSession })),
  isPersistenceUnavailable: jest.fn(() => false),
}))

import { hashPassword } from '@/lib/server/auth'
import { resetAuthRateLimitsForTests } from '@/lib/server/authRateLimit'
import { POST } from '../route'

describe('password login transition', () => {
  const previous = process.env.FEYNMAN_WATCHA_OAUTH_ENABLED

  afterEach(() => {
    jest.clearAllMocks()
    resetAuthRateLimitsForTests()
    if (previous === undefined) delete process.env.FEYNMAN_WATCHA_OAUTH_ENABLED
    else process.env.FEYNMAN_WATCHA_OAUTH_ENABLED = previous
  })

  it('rejects password login after Watcha becomes the only provider', async () => {
    process.env.FEYNMAN_WATCHA_OAUTH_ENABLED = 'true'
    const response = await POST(new Request('https://reader.deline.top/api/auth/password/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'reader', password: 'password123' }),
    }))
    expect(response.status).toBe(403)
    expect(findByUsername).not.toHaveBeenCalled()
  })

  it('keeps password login available while Watcha is disabled', async () => {
    process.env.FEYNMAN_WATCHA_OAUTH_ENABLED = 'false'
    findByUsername.mockResolvedValue({ id: 'user-1', username: 'reader' })
    findPasswordHashByUsername.mockResolvedValue(hashPassword('password123'))
    createSession.mockResolvedValue({ id: 'session', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    const response = await POST(new Request('https://reader.deline.top/api/auth/password/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'reader', password: 'password123' }),
    }))
    expect(response.status).toBe(200)
  })

  it('rejects oversized chunked credentials before touching persistence', async () => {
    process.env.FEYNMAN_WATCHA_OAUTH_ENABLED = 'false'
    const response = await POST(new Request('https://reader.deline.top/api/auth/password/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'reader', password: 'x'.repeat(20_000) }),
    }))
    expect(response.status).toBe(413)
    expect(findByUsername).not.toHaveBeenCalled()
  })

  it('returns 429 before password verification after repeated failures', async () => {
    process.env.FEYNMAN_WATCHA_OAUTH_ENABLED = 'false'
    findByUsername.mockResolvedValue(null)
    findPasswordHashByUsername.mockResolvedValue(null)
    const request = () => new Request('https://reader.deline.top/api/auth/password/login', {
      method: 'POST',
      headers: { 'x-real-ip': '198.51.100.21' },
      body: JSON.stringify({ username: 'locked-reader', password: 'wrong' }),
    })
    for (let index = 0; index < 5; index += 1) await expect(POST(request())).resolves.toHaveProperty('status', 401)
    await expect(POST(request())).resolves.toHaveProperty('status', 429)
    expect(findByUsername).toHaveBeenCalledTimes(5)
  })
})
