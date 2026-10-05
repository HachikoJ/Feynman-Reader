import { NextRequest } from 'next/server'
import { proxy } from '../proxy'

describe('request CSP nonce', () => {
  it('creates a per-request nonce and never enables unsafe-inline for scripts', () => {
    const first = proxy(new NextRequest('https://reader.example.test/'))
    const second = proxy(new NextRequest('https://reader.example.test/'))
    const firstPolicy = first.headers.get('content-security-policy') || ''
    const secondPolicy = second.headers.get('content-security-policy') || ''
    expect(firstPolicy).toContain("script-src 'self' 'nonce-")
    expect(firstPolicy).toContain("'strict-dynamic'")
    expect(firstPolicy).not.toContain("script-src 'self' 'unsafe-inline'")
    expect(firstPolicy).toContain("style-src 'self' 'unsafe-inline'")
    expect(firstPolicy).not.toBe(secondPolicy)
    expect(first.headers.get('x-middleware-next')).toBe('1')
  })

  it('allows eval only for the development webpack client', () => {
    const originalNodeEnv = process.env.NODE_ENV
    const mutableEnv = process.env as Record<string, string | undefined>
    try {
      mutableEnv.NODE_ENV = 'development'
      expect(proxy(new NextRequest('https://reader.example.test/')).headers.get('content-security-policy'))
        .toContain("script-src 'self' 'nonce-")
      expect(proxy(new NextRequest('https://reader.example.test/')).headers.get('content-security-policy'))
        .toContain("'unsafe-eval'")

      mutableEnv.NODE_ENV = 'production'
      expect(proxy(new NextRequest('https://reader.example.test/')).headers.get('content-security-policy'))
        .not.toContain("'unsafe-eval'")
    } finally {
      mutableEnv.NODE_ENV = originalNodeEnv
    }
  })
})
