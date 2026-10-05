/** @jest-environment node */

import {
  checkPasswordLoginRateLimit,
  clearPasswordLoginFailures,
  recordPasswordLoginFailure,
  resetAuthRateLimitsForTests,
} from '../authRateLimit'

describe('password authentication rate limits', () => {
  const request = () => new Request('https://reader.deline.top/api/auth/password/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': '198.51.100.20' },
    body: '{}',
  })

  beforeEach(() => resetAuthRateLimitsForTests())

  it('temporarily blocks an account after repeated failures and clears after success', () => {
    for (let index = 0; index < 5; index += 1) recordPasswordLoginFailure('reader')
    expect(checkPasswordLoginRateLimit(request(), 'reader')).toMatchObject({ allowed: false })
    clearPasswordLoginFailures('reader')
    expect(checkPasswordLoginRateLimit(request(), 'reader').allowed).toBe(true)
  })

  it('limits repeated attempts from one IP and provides a retry interval', () => {
    for (let index = 0; index < 30; index += 1) expect(checkPasswordLoginRateLimit(request(), `reader-${index}`).allowed).toBe(true)
    expect(checkPasswordLoginRateLimit(request(), 'reader-last')).toMatchObject({ allowed: false, retryAfter: expect.any(Number) })
  })
})
