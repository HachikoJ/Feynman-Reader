const findSession = jest.fn()
const getMigrationState = jest.fn()
const migrateUserData = jest.fn()

jest.mock('@/lib/server/persistence', () => ({
  getPersistence: jest.fn(() => ({ findSession, getMigrationState, migrateUserData })),
  isPersistenceUnavailable: jest.fn(() => false),
}))

import { GET, POST } from '../route'

describe('migration activation method and CSRF boundary', () => {
  beforeEach(() => {
    findSession.mockResolvedValue({ userId: 'user-1', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    getMigrationState.mockResolvedValue({ status: 'running', syncVersion: 2 })
    migrateUserData.mockResolvedValue({ status: 'completed' })
  })

  afterEach(() => jest.clearAllMocks())

  it('keeps GET read-only even when the old activate query is supplied', async () => {
    const response = await GET(new Request('https://reader.deline.top/api/account/migration?activate=1', {
      headers: { cookie: 'feynman_session=session-1' },
    }))

    expect(response.status).toBe(200)
    expect(getMigrationState).toHaveBeenCalledWith('user-1', false)
  })

  it('activates only through same-origin POST', async () => {
    const response = await POST(new Request('https://reader.deline.top/api/account/migration', {
      method: 'POST',
      headers: { cookie: 'feynman_session=session-1', origin: 'https://reader.deline.top', 'content-type': 'application/json' },
      body: JSON.stringify({ activate: true }),
    }))

    expect(response.status).toBe(200)
    expect(getMigrationState).toHaveBeenCalledWith('user-1', true)
    expect(migrateUserData).not.toHaveBeenCalled()
  })

  it('rejects cross-origin activation without changing state', async () => {
    const response = await POST(new Request('https://reader.deline.top/api/account/migration', {
      method: 'POST',
      headers: { cookie: 'feynman_session=session-1', origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ activate: true }),
    }))

    expect(response.status).toBe(403)
    expect(getMigrationState).not.toHaveBeenCalled()
  })
})
