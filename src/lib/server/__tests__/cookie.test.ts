import { readCookieValue } from '../cookie'

describe('cookie parsing', () => {
  it('returns decoded values', () => {
    const request = new Request('https://reader.deline.top/', { headers: { cookie: 'feynman_session=session%2Did' } })
    expect(readCookieValue(request, 'feynman_session')).toBe('session-id')
  })

  it('treats malformed percent encoding as absent', () => {
    const request = new Request('https://reader.deline.top/', { headers: { cookie: 'feynman_session=%' } })
    expect(readCookieValue(request, 'feynman_session')).toBeNull()
  })
})
