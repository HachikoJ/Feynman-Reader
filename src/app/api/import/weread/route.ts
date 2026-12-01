import { NextResponse } from 'next/server'
import { sessionUserId } from '@/lib/server/sessionUser'
import { isPersistenceUnavailable } from '@/lib/server/persistence'
import { readJsonBody, requestBodyErrorResponse } from '@/lib/server/requestBody'
import { WEREAD_SKILL_VERSION } from '@/lib/weread'

export const runtime = 'nodejs'
const GATEWAY_URL = 'https://i.weread.qq.com/api/agent/gateway'
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

function json(payload: unknown, status = 200): NextResponse {
  return NextResponse.json(payload, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function readGatewayResponse(response: Response): Promise<Record<string, unknown>> {
  if (!response.body || Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw new Error('Invalid upstream response')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel()
        throw new Error('Upstream response exceeded limit')
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    reader.releaseLock()
  }
  const value: unknown = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid upstream response')
  return value as Record<string, unknown>
}

/** Relays only the three official read-only endpoints needed for personal notes. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!await sessionUserId(request)) return json({ error: '登录后才能读取并导入微信读书笔记。' }, 401)
    const payload = await readJsonBody<Record<string, unknown>>(request, 8 * 1024)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json({ error: '请求格式无效。' }, 400)
    const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
    if (!/^wrk-[\x21-\x7e]+$/.test(apiKey) || apiKey.length > 512) return json({ error: '请填写微信读书官方提供的 wrk- 开头 API Key。' }, 400)

    const upstream: Record<string, unknown> = { skill_version: WEREAD_SKILL_VERSION }
    if (payload.apiName === '/user/notebooks') {
      upstream.api_name = '/user/notebooks'
      upstream.count = 100
      if (payload.lastSort !== undefined) {
        if (!Number.isSafeInteger(payload.lastSort) || Number(payload.lastSort) < 0) return json({ error: '分页位置无效。' }, 400)
        upstream.lastSort = payload.lastSort
      }
    } else if (payload.apiName === '/book/bookmarklist' || payload.apiName === '/review/list/mine') {
      if (typeof payload.bookId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.bookId)) return json({ error: '书籍标识无效。' }, 400)
      upstream.api_name = payload.apiName
      if (payload.apiName === '/book/bookmarklist') {
        upstream.bookId = payload.bookId
      } else {
        if (payload.synckey !== undefined && (!Number.isSafeInteger(payload.synckey) || Number(payload.synckey) < 0)) return json({ error: '分页位置无效。' }, 400)
        upstream.bookid = payload.bookId
        upstream.count = 100
        upstream.synckey = payload.synckey ?? 0
      }
    } else {
      return json({ error: '仅支持读取个人笔记本、划线和想法。' }, 400)
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20_000)
    const cancel = () => controller.abort()
    request.signal.addEventListener('abort', cancel, { once: true })
    try {
      if (request.signal.aborted) controller.abort()
      const response = await fetch(GATEWAY_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(upstream),
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal
      })
      if (response.status === 401 || response.status === 403) return json({ error: '微信读书 API Key 无效或已过期，请在官方页面重新获取。' }, 403)
      if (response.status === 429) return json({ error: '微信读书请求过于频繁，请稍后重试。' }, 429)
      if (!response.ok) return json({ error: '微信读书服务暂时不可用，请稍后重试。' }, 502)
      const result = await readGatewayResponse(response)
      if (result.upgrade_info) return json({ error: '微信读书接口需要更新适配，请先使用导出笔记导入。' }, 409)
      if (result.errcode !== undefined && result.errcode !== 0) return json({ error: '微信读书未能读取个人笔记，请检查 API Key 后重试。' }, 502)
      const data = result.data && typeof result.data === 'object' && !Array.isArray(result.data)
        ? result.data as Record<string, unknown> : result
      // Keep gateway diagnostics, credentials and unrelated fields out of browser responses.
      const fields = payload.apiName === '/user/notebooks'
        ? ['books', 'hasMore']
        : payload.apiName === '/book/bookmarklist' ? ['updated', 'chapters'] : ['reviews', 'hasMore', 'synckey']
      return json(Object.fromEntries(fields.filter(field => data[field] !== undefined).map(field => [field, data[field]])))
    } finally {
      clearTimeout(timeout)
      request.signal.removeEventListener('abort', cancel)
    }
  } catch (error) {
    const bodyError = requestBodyErrorResponse(error)
    if (bodyError) return json({ error: bodyError.message }, bodyError.status)
    if (isPersistenceUnavailable(error)) return json({ error: '账号服务暂时不可用，请稍后重试。' }, 503)
    return json({ error: '微信读书读取失败或超时，请稍后重试。' }, 502)
  }
}
