import { NextResponse } from 'next/server'
import { getPersistence, isPersistenceUnavailable } from '@/lib/server/persistence'
import { sessionUserId } from '@/lib/server/sessionUser'

export const runtime = 'nodejs'

function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')?.trim()
  if (!origin) return false
  const requestUrl = new URL(request.url)
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const expected = forwardedProto && forwardedHost
    ? `${forwardedProto}://${forwardedHost}`
    : requestUrl.origin
  try {
    return new URL(origin).origin === expected
  } catch {
    return false
  }
}

function unavailable(error: unknown): NextResponse | null {
    return isPersistenceUnavailable(error)
      ? NextResponse.json({ error: '账号服务数据库尚未配置或迁移未完成。' }, { status: 503 })
    : null
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const userId = await sessionUserId(request)
    if (!userId) return NextResponse.json({ error: '未登录。' }, { status: 401 })
    const store = getPersistence()
    if (!store.getMigrationState) return NextResponse.json({ error: '数据库尚未启用迁移功能。' }, { status: 501 })
    return NextResponse.json(await store.getMigrationState(userId, false), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return unavailable(error) || NextResponse.json({ error: '读取迁移状态失败。' }, { status: 500 })
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  if (Number(request.headers.get('content-length') || 0) > 20 * 1024 * 1024) return NextResponse.json({ error: '迁移数据超过 20 MB 限制。' }, { status: 413 })
  try {
    const userId = await sessionUserId(request)
    if (!userId) return NextResponse.json({ error: '未登录。' }, { status: 401 })
    const store = getPersistence()
    const payload = await request.json()
    if (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as { activate?: unknown }).activate === true) {
      if (!hasSameOrigin(request)) return NextResponse.json({ error: '请求来源无效。' }, { status: 403 })
      if (!store.getMigrationState) return NextResponse.json({ error: '数据库尚未启用迁移功能。' }, { status: 501 })
      return NextResponse.json(await store.getMigrationState(userId, true), { headers: { 'Cache-Control': 'no-store' } })
    }
    if (!store.migrateUserData) return NextResponse.json({ error: '数据库尚未启用迁移功能。' }, { status: 501 })
    return NextResponse.json(await store.migrateUserData(userId, payload))
  } catch (error) {
    return unavailable(error) || NextResponse.json({ error: error instanceof Error ? error.message : '历史数据迁移失败。' }, { status: 400 })
  }
}
