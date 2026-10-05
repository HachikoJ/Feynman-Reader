const WINDOW_MS = 15 * 60 * 1000
const LOGIN_IP_LIMIT = 30
const LOGIN_ACCOUNT_FAILURE_LIMIT = 5
const REGISTRATION_IP_LIMIT = 10
const PASSWORD_CHANGE_IP_LIMIT = 20

type Counter = { count: number; startedAt: number }
const counters = new Map<string, Counter>()
const accountFailures = new Map<string, Counter>()

function securityLog(event: 'auth_rate_limit' | 'auth_account_locked' | 'auth_failure', fields: Record<string, unknown>): void {
  // Keep security events visible in production logs without recording usernames or IPs.
  globalThis.console.warn(JSON.stringify({ event, ...fields }))
}

function clientIp(request: Request): string {
  // Nginx overwrites X-Real-IP from the socket address. Prefer it so a client
  // cannot spoof the first X-Forwarded-For value to evade the limiter.
  return request.headers.get('x-real-ip')?.trim()
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown'
}

function prune(now = Date.now()): void {
  for (const [key, value] of counters) if (now - value.startedAt >= WINDOW_MS) counters.delete(key)
  for (const [key, value] of accountFailures) if (now - value.startedAt >= WINDOW_MS) accountFailures.delete(key)
  while (counters.size > 10_000) counters.delete(counters.keys().next().value as string)
  while (accountFailures.size > 10_000) accountFailures.delete(accountFailures.keys().next().value as string)
}

function take(key: string, limit: number, now = Date.now()): { allowed: boolean; retryAfter: number } {
  prune(now)
  const current = counters.get(key)
  if (!current || now - current.startedAt >= WINDOW_MS) {
    counters.set(key, { count: 1, startedAt: now })
    return { allowed: true, retryAfter: 0 }
  }
  if (current.count >= limit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((WINDOW_MS - (now - current.startedAt)) / 1000)) }
  }
  current.count += 1
  return { allowed: true, retryAfter: 0 }
}

function checkAccountFailure(key: string, now = Date.now()): { allowed: boolean; retryAfter: number } {
  prune(now)
  const current = accountFailures.get(key)
  if (!current || now - current.startedAt >= WINDOW_MS) {
    accountFailures.delete(key)
    return { allowed: true, retryAfter: 0 }
  }
  if (current.count >= LOGIN_ACCOUNT_FAILURE_LIMIT) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((WINDOW_MS - (now - current.startedAt)) / 1000)) }
  }
  return { allowed: true, retryAfter: 0 }
}

export function checkPasswordLoginRateLimit(request: Request, username: string): { allowed: boolean; retryAfter: number } {
  const ip = take(`login:ip:${clientIp(request)}`, LOGIN_IP_LIMIT)
  const account = checkAccountFailure(`login:account:${username}`)
  const decision = !ip.allowed ? ip : account
  if (!decision.allowed) securityLog('auth_rate_limit', { scope: !ip.allowed ? 'ip' : 'account', retryAfter: decision.retryAfter })
  return decision
}

export function recordPasswordLoginFailure(username: string): void {
  prune()
  const key = `login:account:${username}`
  const now = Date.now()
  const current = accountFailures.get(key)
  if (!current || now - current.startedAt >= WINDOW_MS) accountFailures.set(key, { count: 1, startedAt: now })
  else current.count += 1
  const count = accountFailures.get(key)?.count || 1
  securityLog(count >= LOGIN_ACCOUNT_FAILURE_LIMIT ? 'auth_account_locked' : 'auth_failure', { count })
}

export function clearPasswordLoginFailures(username: string): void {
  accountFailures.delete(`login:account:${username}`)
}

export function checkAuthOperationRateLimit(request: Request, operation: 'register' | 'password-change' | 'merge'): { allowed: boolean; retryAfter: number } {
  const limit = operation === 'register' ? REGISTRATION_IP_LIMIT : PASSWORD_CHANGE_IP_LIMIT
  const decision = take(`${operation}:ip:${clientIp(request)}`, limit)
  if (!decision.allowed) securityLog('auth_rate_limit', { operation, retryAfter: decision.retryAfter })
  return decision
}

export function resetAuthRateLimitsForTests(): void {
  counters.clear()
  accountFailures.clear()
}
