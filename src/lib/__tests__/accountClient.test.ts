/** @jest-environment node */

jest.mock('../store', () => ({
  flushPendingStoreWrites: jest.fn(),
  resetStoreCache: jest.fn(),
}))

import { logout } from '../accountClient'
import { flushPendingStoreWrites, resetStoreCache } from '../store'

describe('account logout', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.clearAllMocks()
  })

  it('flushes old-account writes before revoking the session and resetting the store', async () => {
    const order: string[] = []
    jest.mocked(flushPendingStoreWrites).mockImplementation(async () => { order.push('flush') })
    jest.mocked(resetStoreCache).mockImplementation(() => { order.push('reset') })
    global.fetch = jest.fn(async () => {
      order.push('logout')
      return new Response(null, { status: 204 })
    })

    await logout()

    expect(order).toEqual(['flush', 'logout', 'reset'])
  })

  it('still revokes the session and resets the store when flushing has a persistence error', async () => {
    jest.mocked(flushPendingStoreWrites).mockRejectedValue(new Error('old account write failed'))
    const fetchMock = jest.fn(async () => new Response(null, { status: 204 }))
    global.fetch = fetchMock

    await expect(logout()).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout/', { method: 'POST', credentials: 'include' })
    expect(resetStoreCache).toHaveBeenCalledTimes(1)
  })
})
