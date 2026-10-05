const findSession = jest.fn()
const findUserById = jest.fn()
const saveUserProfilePatch = jest.fn()

jest.mock('@/lib/server/persistence', () => ({
  getPersistence: jest.fn(() => ({ findSession, findUserById, saveUserProfilePatch })),
  isPersistenceUnavailable: jest.fn(() => false),
}))

import { PATCH } from '../route'

describe('profile avatar limits', () => {
  beforeEach(() => {
    findSession.mockResolvedValue({ userId: 'user-1', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    findUserById.mockResolvedValue({ id: 'user-1', username: 'reader', displayName: 'Reader' })
    saveUserProfilePatch.mockResolvedValue({ customAvatarUrl: null })
  })

  afterEach(() => jest.clearAllMocks())

  it('rejects oversized data URLs before writing profile data', async () => {
    const response = await PATCH(new Request('https://reader.deline.top/api/auth/profile', {
      method: 'PATCH',
      headers: { cookie: 'feynman_session=session-1', 'content-type': 'application/json' },
      body: JSON.stringify({ avatarUrl: `data:image/webp;base64,${'A'.repeat(256 * 1024)}` }),
    }))
    expect(response.status).toBe(400)
    expect(saveUserProfilePatch).not.toHaveBeenCalled()
  })

  it('accepts a bounded thumbnail or HTTPS URL and returns no unbounded data', async () => {
    const response = await PATCH(new Request('https://reader.deline.top/api/auth/profile', {
      method: 'PATCH',
      headers: { cookie: 'feynman_session=session-1', 'content-type': 'application/json' },
      body: JSON.stringify({ avatarUrl: 'https://example.test/avatar.webp' }),
    }))
    expect(response.status).toBe(200)
    expect(saveUserProfilePatch).toHaveBeenCalledWith('user-1', { customAvatarUrl: 'https://example.test/avatar.webp' })
  })
})
