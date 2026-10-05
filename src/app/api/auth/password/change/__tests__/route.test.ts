const findSession = jest.fn()
const findUserById = jest.fn()
const findPasswordHashByUsername = jest.fn()
const updatePasswordHash = jest.fn()
const revokeUserSessions = jest.fn()

jest.mock('@/lib/server/persistence', () => ({
  getPersistence: jest.fn(() => ({ findSession, findUserById, findPasswordHashByUsername, updatePasswordHash, revokeUserSessions })),
  isPersistenceUnavailable: jest.fn(() => false),
}))

import { hashPassword } from '@/lib/server/auth'
import { PATCH } from '../route'

describe('password change session revocation', () => {
  beforeEach(() => {
    findSession.mockResolvedValue({ userId: 'user-1', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    findUserById.mockResolvedValue({ id: 'user-1', username: 'reader' })
    findPasswordHashByUsername.mockResolvedValue(hashPassword('old-password'))
    updatePasswordHash.mockResolvedValue(undefined)
    revokeUserSessions.mockResolvedValue(undefined)
  })

  afterEach(() => jest.clearAllMocks())

  it('revokes every session after changing the password', async () => {
    const response = await PATCH(new Request('https://reader.deline.top/api/auth/password/change', {
      method: 'PATCH',
      headers: { cookie: 'feynman_session=session-1', 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'old-password', newPassword: 'new-password' }),
    }))

    expect(response.status).toBe(200)
    expect(updatePasswordHash).toHaveBeenCalledWith('user-1', expect.stringMatching(/^scrypt\$/))
    expect(revokeUserSessions).toHaveBeenCalledWith('user-1')
    expect(revokeUserSessions.mock.invocationCallOrder[0]).toBeGreaterThan(updatePasswordHash.mock.invocationCallOrder[0])
  })
})
