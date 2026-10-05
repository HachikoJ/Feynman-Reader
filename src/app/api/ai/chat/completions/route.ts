import OpenAI from 'openai'
import { NextResponse } from 'next/server'
import { decryptApiKey } from '@/lib/server/apiKeyVault'
import { getPersistence, isPersistenceUnavailable } from '@/lib/server/persistence'
import { sessionUserId } from '@/lib/server/sessionUser'
import { TOKENDANCE_GATEWAY_URL, TOKENDANCE_REQUEST_APP_URL } from '@/lib/tokendance'
import { isDeepSeekOfficialEnabled, isTokenDanceEnabled } from '@/lib/aiProviderPolicy'
import { acquireAiRequest, estimateAiTokens, releaseAiRequest, validateAiRequest, type ValidatedAiRequest } from '@/lib/server/aiRequestGuard'
import { readJsonBody, requestBodyErrorResponse } from '@/lib/server/requestBody'

export const runtime = 'nodejs'

function isStructuredOutputUnsupported(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as Record<string, unknown>
  if (candidate.status !== 400) return false
  const details = [
    candidate.message,
    candidate.code,
    candidate.type,
    candidate.error && typeof candidate.error === 'object'
      ? (candidate.error as Record<string, unknown>).message
      : undefined,
    candidate.error && typeof candidate.error === 'object'
      ? (candidate.error as Record<string, unknown>).code
      : undefined,
    candidate.error && typeof candidate.error === 'object'
      ? (candidate.error as Record<string, unknown>).param
      : undefined
  ]
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase()
  return details.includes('response_format')
    || details.includes('json_object')
    || details.includes('structured output')
    || details.includes('structured_output')
}

function getRecoveryAction(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const headers = (error as { headers?: unknown }).headers
  if (!headers || typeof headers !== 'object') return null
  const value = 'get' in headers && typeof (headers as { get?: unknown }).get === 'function'
    ? (headers as { get(name: string): string | null }).get('TokenDance-Recovery-Action')
    : (headers as Record<string, unknown>)['TokenDance-Recovery-Action']
  return value === 'top_up_balance' || value === 'reauthorize_api_key' || value === 'api_key_quota' ? value : null
}

export async function POST(request: Request): Promise<NextResponse> {
  let rateKey: string | null = null
  try {
    const userId = await sessionUserId(request)
    if (!userId) return NextResponse.json({ error: { message: '未登录。' } }, { status: 401 })
    const requestedProvider = request.headers.get('x-feynman-ai-provider') === 'deepseek' ? 'deepseek' : 'tokendance'
    if (requestedProvider === 'tokendance' && !isTokenDanceEnabled()) {
      return NextResponse.json({ error: { message: '当前部署暂未开放 TokenDance AI 配置渠道。' } }, { status: 503 })
    }
    if (requestedProvider === 'deepseek' && !isDeepSeekOfficialEnabled()) {
      return NextResponse.json({ error: { message: '当前部署暂未开放 DeepSeek 官方配置渠道。' } }, { status: 503 })
    }
    const payload = await readJsonBody<Record<string, unknown>>(request, 512 * 1024)
    const validated = validateAiRequest(payload, requestedProvider)
    if ('status' in validated) return NextResponse.json({ error: { message: validated.message } }, { status: validated.status })
    const guard = validated as ValidatedAiRequest
    const rate = acquireAiRequest(request, userId, estimateAiTokens(guard))
    if (!rate.allowed) return NextResponse.json({ error: { code: 'AI_RATE_LIMITED', message: 'AI 请求过于频繁或已达到今日额度，请稍后再试。' } }, { status: 429, headers: { 'Retry-After': String(rate.retryAfter) } })
    rateKey = rate.key
    const store = getPersistence()
    const record = await store.getApiKey(userId, requestedProvider)
    if (!record) return NextResponse.json({ error: { message: `请先在设置中配置${requestedProvider === 'deepseek' ? ' DeepSeek 官方' : ' TokenDance'} API Key，并确认 AI 数据传输同意。` } }, { status: 403 })
    const secret = decryptApiKey(record.secret)
    const client = new OpenAI({
      baseURL: requestedProvider === 'deepseek' ? 'https://api.deepseek.com' : TOKENDANCE_GATEWAY_URL,
      apiKey: secret,
      ...(requestedProvider === 'tokendance' ? { defaultHeaders: { 'X-App-URL': TOKENDANCE_REQUEST_APP_URL } } : {}),
      maxRetries: 0,
    })
    let completion: OpenAI.Chat.Completions.ChatCompletion
    try {
      completion = await client.chat.completions.create(guard as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming)
    } catch (error) {
      // TokenDance accepts the JSON instruction in the prompt even when a
      // gateway deployment does not expose OpenAI's optional response_format.
      if (guard.response_format && isStructuredOutputUnsupported(error)) {
        const { response_format: _responseFormat, ...fallbackPayload } = guard
        completion = await client.chat.completions.create(
          fallbackPayload as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming
        )
      } else {
        throw error
      }
    }
    return NextResponse.json(completion)
  } catch (error) {
    const bodyError = requestBodyErrorResponse(error)
    if (bodyError) return NextResponse.json({ error: { message: bodyError.message } }, { status: bodyError.status })
    if (isPersistenceUnavailable(error)) return NextResponse.json({ error: { code: 'AI_ACCOUNT_SERVICE_UNAVAILABLE', message: '账号服务暂时不可用，请稍后重试。' } }, { status: 503 })
    const upstreamStatus = typeof error === 'object' && error && 'status' in error && Number.isInteger((error as { status?: unknown }).status)
      ? Number((error as { status: number }).status)
      : 500
    const status = upstreamStatus === 429 ? 429 : upstreamStatus === 413 ? 413 : 502
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    const recoveryAction = getRecoveryAction(error)
    if (recoveryAction) headers.set('TokenDance-Recovery-Action', recoveryAction)
    const code = status === 429 ? 'AI_PROVIDER_RATE_LIMITED' : status === 413 ? 'AI_PROVIDER_REQUEST_TOO_LARGE' : 'AI_PROVIDER_UNAVAILABLE'
    return NextResponse.json({ error: { code, message: 'AI 服务暂时无法完成请求，请稍后重试。' } }, { status, headers })
  } finally {
    if (rateKey) releaseAiRequest(request, rateKey)
  }
}
