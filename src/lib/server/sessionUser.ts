import { sessionCookieName } from './auth'
import { getPersistence } from './persistence'
import { readCookieValue } from './cookie'

export async function sessionUserId(request: Request): Promise<string | null> {
  const sessionId = readCookieValue(request, sessionCookieName())
  if (!sessionId) return null
  const session = await getPersistence().findSession(sessionId)
  return session && Date.parse(session.expiresAt) > Date.now() ? session.userId : null
}
