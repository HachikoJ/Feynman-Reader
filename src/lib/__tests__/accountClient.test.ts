/** @jest-environment node */

jest.mock('../store', () => ({
  flushPendingStoreWrites: jest.fn(),
  resetStoreCache: jest.fn(),
}))

import { logout, safeAccountReturnTo, accountLoginHref, tokendanceLoginHref } from '../accountClient'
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

describe('account return targets', () => {
  it.each([
    ['//evil.example', '/'],
    ['https://evil.example/account', '/'],
    ['\\\\evil.example\\account', '/'],
    ['/account?tab=assistant#keys', '/account?tab=assistant#keys'],
  ])('normalizes %s to %s', (value, expected) => {
    expect(safeAccountReturnTo(value)).toBe(expected)
  })

  it('uses the same safe target for both login links', () => {
    expect(accountLoginHref('//evil.example')).toBe('/login?returnTo=%2F')
    expect(tokendanceLoginHref('//evil.example')).toBe('/api/auth/tokendance/start/?returnTo=%2F')
  })
})
