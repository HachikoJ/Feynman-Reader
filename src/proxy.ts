import { NextResponse, type NextRequest } from 'next/server'

function buildContentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://api.deepseek.com https://tokendance.space",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ')
}

export function proxy(request: NextRequest): NextResponse {
  const randomBytes = new Uint8Array(16)
  crypto.getRandomValues(randomBytes)
  const nonce = btoa(String.fromCharCode(...randomBytes))
  const policy = buildContentSecurityPolicy(nonce)
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', policy)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', policy)
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|icon-.*\\.(?:png|svg|ico)$|.*\\.(?:css|js|map|woff2?|png|jpg|jpeg|webp|avif|mjs)$).*)'],
}
