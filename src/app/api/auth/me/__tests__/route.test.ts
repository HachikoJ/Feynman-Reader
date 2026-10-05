const findSession = jest.fn()

jest.mock('@/lib/server/persistence', () => ({
  getPersistence: jest.fn(() => ({ findSession })),
  isPersistenceUnavailable: jest.fn(() => false),
}))

import { GET } from '../route'

describe('auth session parsing', () => {
  afterEach(() => jest.clearAllMocks())

  it('returns 401 rather than 500 for a malformed session cookie', async () => {
    const response = await GET(new Request('https://reader.deline.top/api/auth/me', {
      headers: { cookie: 'feynman_session=%' },
    }))

    expect(response.status).toBe(401)
    expect(findSession).not.toHaveBeenCalled()
  })
})
