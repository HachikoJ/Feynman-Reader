import { NextResponse } from 'next/server'
import { sessionCookieName } from '@/lib/server/auth'
import { getPersistence, isPersistenceUnavailable } from '@/lib/server/persistence'
import { readCookieValue } from '@/lib/server/cookie'

export const runtime = 'nodejs'

/**
 * Session endpoint placeholder. A production deployment must resolve the
 * HttpOnly feynman_session cookie through the configured persistence adapter.
 * Returning 401 when no adapter/session exists is intentional: the client
 * must never infer authentication from local storage or a caller-supplied ID.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const sessionId = readCookieValue(request, sessionCookieName())
    if (!sessionId) return NextResponse.json({ user: null }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
    const store = getPersistence()
    const session = await store.findSession(sessionId)
    if (!session || Date.parse(session.expiresAt) <= Date.now()) return NextResponse.json({ user: null }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
    const user = await store.findUserById(session.userId)
    return NextResponse.json({ user: user || { id: session.userId } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (isPersistenceUnavailable(error)) return NextResponse.json({ user: null, error: '账号服务尚未配置数据库。' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
    return NextResponse.json({ user: null }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
  }
}
