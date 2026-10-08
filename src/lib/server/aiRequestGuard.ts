export const TOKENDANCE_MODELS = new Set(['deepseek-v4-flash-0731', 'deepseek-v4-flash'])
export const OFFICIAL_DEEPSEEK_MODELS = new Set(['deepseek-v4-flash'])
const MAX_MESSAGES = 80
const MAX_MESSAGE_CHARS = 60_000
const MAX_TOTAL_CHARS = 240_000
const MAX_OUTPUT_TOKENS = 8_000
const WINDOW_MS = 60_000
const DAILY_MS = 24 * 60 * 60 * 1000
const USER_REQUESTS_PER_MINUTE = 20
const IP_REQUESTS_PER_MINUTE = 60
const USER_CONCURRENT_REQUESTS = 2
const IP_CONCURRENT_REQUESTS = 10
const USER_DAILY_TOKENS = 200_000
const IP_DAILY_TOKENS = 1_000_000

type MessageContent = string | Array<{ type: 'text'; text: string }>
type AiMessage = { role: 'system' | 'user' | 'assistant'; content: MessageContent }
export type ValidatedAiRequest = {
  model: string
  messages: AiMessage[]
  stream: false
  max_tokens: number
  temperature?: number
  top_p?: number
  presence_penalty?: number
  frequency_penalty?: number
  response_format?: { type: 'json_object' }
  thinking?: { type: 'disabled' }
}

export type GuardFailure = { status: 400 | 413; message: string }

function textLength(content: MessageContent): number {
  return typeof content === 'string' ? content.length : content.reduce((sum, part) => sum + part.text.length, 0)
}

function normalizeContent(value: unknown): MessageContent | null {
  if (typeof value === 'string' && value.length <= MAX_MESSAGE_CHARS) return value
  if (!Array.isArray(value)) return null
  const parts: Array<{ type: 'text'; text: string }> = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || (item as { type?: unknown }).type !== 'text' || typeof (item as { text?: unknown }).text !== 'string') return null
    const text = (item as { text: string }).text
    if (text.length > MAX_MESSAGE_CHARS) return null
    parts.push({ type: 'text', text })
  }
  return parts
}

function numeric(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null
}

export function validateAiRequest(payload: unknown, provider: 'tokendance' | 'deepseek'): ValidatedAiRequest | GuardFailure {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { status: 400, message: 'AI 请求格式无效。' }
  const raw = payload as Record<string, unknown>
  const allowedKeys = new Set(['model', 'messages', 'stream', 'max_tokens', 'temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'response_format', 'thinking'])
  if (Object.keys(raw).some(key => !allowedKeys.has(key))) return { status: 400, message: 'AI 请求包含不支持的参数。' }
  // The shared client defaults disable model thinking for every AI feature.
  // Preserve that contract without opening arbitrary provider extensions.
  let thinking: { type: 'disabled' } | undefined
  if (raw.thinking !== undefined) {
    if (!raw.thinking || typeof raw.thinking !== 'object' || Array.isArray(raw.thinking)
      || (raw.thinking as Record<string, unknown>).type !== 'disabled'
      || Object.keys(raw.thinking).some(key => key !== 'type')) {
      return { status: 400, message: 'thinking 参数无效。' }
    }
    thinking = { type: 'disabled' }
  }
  if (raw.stream === true) return { status: 400, message: '暂不支持流式请求。' }
  if (raw.stream !== undefined && raw.stream !== false) return { status: 400, message: 'stream 参数无效。' }
  const models = provider === 'deepseek' ? OFFICIAL_DEEPSEEK_MODELS : TOKENDANCE_MODELS
  const model = typeof raw.model === 'string' && models.has(raw.model) ? raw.model : null
  if (!model) return { status: 400, message: 'AI 模型不在允许列表中。' }
  if (!Array.isArray(raw.messages) || raw.messages.length === 0 || raw.messages.length > MAX_MESSAGES) return { status: 400, message: '消息数量超出限制。' }
  const messages: AiMessage[] = []
  let totalChars = 0
  for (const item of raw.messages) {
    if (!item || typeof item !== 'object') return { status: 400, message: '消息格式无效。' }
    const candidate = item as Record<string, unknown>
    if (candidate.role !== 'system' && candidate.role !== 'user' && candidate.role !== 'assistant') return { status: 400, message: '消息角色无效。' }
    const content = normalizeContent(candidate.content)
    if (!content) return { status: 400, message: '消息内容无效或过长。' }
    totalChars += textLength(content)
    if (totalChars > MAX_TOTAL_CHARS) return { status: 413, message: 'AI 输入内容超过限制。' }
    messages.push({ role: candidate.role, content })
  }
  const maxTokens = raw.max_tokens === undefined ? 2_000 : numeric(raw.max_tokens, 1, MAX_OUTPUT_TOKENS)
  if (maxTokens === null) return { status: 400, message: '输出 token 上限无效。' }
  const optional: Pick<ValidatedAiRequest, 'temperature' | 'top_p' | 'presence_penalty' | 'frequency_penalty'> = {}
  const numericFields: Array<[keyof typeof optional, number, number]> = [
    ['temperature', 0, 2], ['top_p', 0, 1], ['presence_penalty', -2, 2], ['frequency_penalty', -2, 2]
  ]
  for (const [key, min, max] of numericFields) {
    if (raw[key] !== undefined) {
      const value = numeric(raw[key], min, max)
      if (value === null) return { status: 400, message: `${key} 参数无效。` }
      optional[key] = value
    }
  }
  let responseFormat: { type: 'json_object' } | undefined
  if (raw.response_format !== undefined) {
    if (!raw.response_format || typeof raw.response_format !== 'object' || (raw.response_format as { type?: unknown }).type !== 'json_object') return { status: 400, message: 'response_format 参数无效。' }
    responseFormat = { type: 'json_object' }
  }
  return { model, messages, stream: false, max_tokens: maxTokens, ...optional, ...(responseFormat ? { response_format: responseFormat } : {}), ...(thinking ? { thinking } : {}) }
}

type UsageBucket = { windowStartedAt: number; requests: number; inFlight: number; dayStartedAt: number; tokens: number }
const userBuckets = new Map<string, UsageBucket>()
const ipBuckets = new Map<string, UsageBucket>()

function clientIp(request: Request): string {
  return request.headers.get('x-real-ip')?.trim() || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
}

function bucket(map: Map<string, UsageBucket>, key: string, now: number): UsageBucket {
  const current = map.get(key)
  if (!current || now - current.dayStartedAt >= DAILY_MS) {
    const fresh = { windowStartedAt: now, requests: 0, inFlight: 0, dayStartedAt: now, tokens: 0 }
    map.set(key, fresh)
    return fresh
  }
  if (now - current.windowStartedAt >= WINDOW_MS) {
    current.windowStartedAt = now
    current.requests = 0
  }
  return current
}

export function acquireAiRequest(request: Request, userId: string, estimatedTokens: number): { allowed: boolean; retryAfter: number; key: string } {
  const now = Date.now()
  const user = bucket(userBuckets, userId, now)
  const ip = bucket(ipBuckets, clientIp(request), now)
  const retryAfter = Math.max(1, Math.ceil((WINDOW_MS - (now - user.windowStartedAt)) / 1000))
  if (user.requests >= USER_REQUESTS_PER_MINUTE || ip.requests >= IP_REQUESTS_PER_MINUTE || user.inFlight >= USER_CONCURRENT_REQUESTS || ip.inFlight >= IP_CONCURRENT_REQUESTS || user.tokens + estimatedTokens > USER_DAILY_TOKENS || ip.tokens + estimatedTokens > IP_DAILY_TOKENS) {
    return { allowed: false, retryAfter, key: userId }
  }
  user.requests += 1
  user.inFlight += 1
  user.tokens += estimatedTokens
  ip.requests += 1
  ip.inFlight += 1
  ip.tokens += estimatedTokens
  return { allowed: true, retryAfter: 0, key: userId }
}

export function releaseAiRequest(request: Request, userId: string): void {
  const now = Date.now()
  const user = bucket(userBuckets, userId, now)
  const ip = bucket(ipBuckets, clientIp(request), now)
  user.inFlight = Math.max(0, user.inFlight - 1)
  ip.inFlight = Math.max(0, ip.inFlight - 1)
}

export function estimateAiTokens(input: ValidatedAiRequest): number {
  const chars = input.messages.reduce((sum, message) => sum + textLength(message.content), 0)
  return Math.ceil(chars / 4) + input.max_tokens
}

export function resetAiRequestLimitsForTests(): void {
  userBuckets.clear()
  ipBuckets.clear()
}
