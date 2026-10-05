import { NextResponse } from 'next/server'
import { sessionCookieName, sessionCookieOptions } from '@/lib/server/auth'
import { getPersistence } from '@/lib/server/persistence'
import { readCookieValue } from '@/lib/server/cookie'

export const runtime = 'nodejs'

export async function POST(request: Request): Promise<NextResponse> {
  const sessionId = readCookieValue(request, sessionCookieName())
  const response = new NextResponse(null, { status: 204 })
  response.headers.append('Set-Cookie', sessionCookieOptions(new Date(0), request))
  if (!sessionId) return response

  try {
    await getPersistence().deleteSession(sessionId)
  } catch {
    // Clearing the browser cookie still logs the user out locally if the database is unavailable.
  }
  return response
}
