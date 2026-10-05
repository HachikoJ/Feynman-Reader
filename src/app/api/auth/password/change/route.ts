import { NextResponse } from 'next/server'
import { hashPassword, verifyPassword } from '@/lib/server/auth'
import { getPersistence, isPersistenceUnavailable } from '@/lib/server/persistence'
import { isPasswordAuthEnabled } from '@/lib/server/authConfig'
import { sessionUserId } from '@/lib/server/sessionUser'
import { checkAuthOperationRateLimit } from '@/lib/server/authRateLimit'
import { readJsonBody, requestBodyErrorResponse } from '@/lib/server/requestBody'

export const runtime = 'nodejs'

export async function PATCH(request: Request): Promise<NextResponse> {
  if (!isPasswordAuthEnabled()) return NextResponse.json({ error: '用户名密码账号已停止维护，请迁移至观猹账号。' }, { status: 403 })
  try {
    const userId = await sessionUserId(request)
    if (!userId) return NextResponse.json({ error: '未登录。' }, { status: 401 })
    const body = await readJsonBody<{ currentPassword?: unknown; newPassword?: unknown }>(request, 16 * 1024)
    const rate = checkAuthOperationRateLimit(request, 'password-change')
    if (!rate.allowed) return NextResponse.json({ error: '密码修改尝试过于频繁，请稍后再试。' }, { status: 429, headers: { 'Retry-After': String(rate.retryAfter) } })
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
    const store = getPersistence()
    const user = await store.findUserById(userId)
    if (!user?.username || !store.findPasswordHashByUsername || !store.updatePasswordHash || !store.revokeUserSessions) {
      return NextResponse.json({ error: '当前账号不支持修改密码。' }, { status: 400 })
    }
    const passwordHash = await store.findPasswordHashByUsername(user.username)
    if (!passwordHash || !verifyPassword(currentPassword, passwordHash)) {
      return NextResponse.json({ error: '当前密码不正确。' }, { status: 400 })
    }
    await store.updatePasswordHash(userId, hashPassword(newPassword))
    await store.revokeUserSessions(userId)
    return NextResponse.json({ ok: true })
  } catch (error) {
    const bodyError = requestBodyErrorResponse(error)
    if (bodyError) return NextResponse.json({ error: bodyError.message }, { status: bodyError.status })
    if (isPersistenceUnavailable(error)) return NextResponse.json({ error: '账号服务数据库尚未配置或迁移未完成。' }, { status: 503 })
    return NextResponse.json({ error: error instanceof Error ? error.message : '修改密码失败。' }, { status: 400 })
  }
}
