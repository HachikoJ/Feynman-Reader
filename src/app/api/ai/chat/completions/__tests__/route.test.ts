const mockCompletionCreate = jest.fn()

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn(() => ({ chat: { completions: { create: mockCompletionCreate } } }))
}))

jest.mock('@/lib/server/apiKeyVault', () => ({ decryptApiKey: jest.fn(() => 'sk-test') }))
jest.mock('@/lib/server/persistence', () => ({
  getPersistence: jest.fn(() => ({ getApiKey: jest.fn(async () => ({ secret: {} })) })),
  isPersistenceUnavailable: jest.fn(() => false),
}))
jest.mock('@/lib/server/sessionUser', () => ({ sessionUserId: jest.fn(async () => 'user-1') }))
jest.mock('@/lib/store', () => ({ getSettings: jest.fn(() => ({ aiProvider: 'tokendance' })), addAIUsageRecord: jest.fn() }))

import { POST } from '../route'
import { resetAiRequestLimitsForTests } from '@/lib/server/aiRequestGuard'
import { withDeepSeekDefaults } from '@/lib/deepseek'

describe('AI completion proxy', () => {
  beforeEach(() => {
    mockCompletionCreate.mockReset()
    resetAiRequestLimitsForTests()
  })

  it.each([
    ['deep analysis', { temperature: 0.7, max_tokens: 2000 }],
    ['Feynman assistant', { temperature: 0.6 }],
  ] as const)('accepts the actual client request defaults for %s', async (_feature, options) => {
    const completion = { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }
    mockCompletionCreate.mockResolvedValue(completion)
    const payload = withDeepSeekDefaults({
      messages: [{ role: 'user' as const, content: 'Explain Feynman learning.' }],
      ...options,
    }, 'tokendance')
    const response = await POST(new Request('https://reader.deline.top/api/ai/chat/completions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(completion)
    expect(mockCompletionCreate).toHaveBeenCalledTimes(1)
    expect(mockCompletionCreate).toHaveBeenCalledWith({
      ...payload, stream: false, max_tokens: 'max_tokens' in options ? options.max_tokens : 2000,
    })
  })

  it('retries TokenDance JSON requests without unsupported response_format', async () => {
    mockCompletionCreate
      .mockRejectedValueOnce(Object.assign(new Error('response_format json_object is not supported'), { status: 400 }))
      .mockResolvedValueOnce({ choices: [{ message: { content: '{"ok":true}' } }] })

    const response = await POST(new Request('https://reader.deline.top/api/ai/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        model: 'deepseek-v4-flash-0731',
        messages: [{ role: 'user', content: 'return JSON' }],
        response_format: { type: 'json_object' }
      })
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ choices: [{ message: { content: '{"ok":true}' } }] })
    expect(mockCompletionCreate).toHaveBeenCalledTimes(2)
    expect(mockCompletionCreate.mock.calls[0][0].response_format).toEqual({ type: 'json_object' })
    expect(mockCompletionCreate.mock.calls[1][0]).not.toHaveProperty('response_format')
  })

  it('rejects unsupported payloads before constructing an upstream request', async () => {
    const response = await POST(new Request('https://reader.deline.top/api/ai/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'x' }] }),
    }))
    expect(response.status).toBe(400)
    expect(mockCompletionCreate).not.toHaveBeenCalled()
  })

  it('does not expose provider error details', async () => {
    mockCompletionCreate.mockRejectedValue(Object.assign(new Error('secret-key and https://internal.example/stack leaked'), { status: 500 }))
    const response = await POST(new Request('https://reader.deline.top/api/ai/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'deepseek-v4-flash-0731', messages: [{ role: 'user', content: 'hello' }] }),
    }))
    expect(response.status).toBe(502)
    const data = await response.json()
    expect(data).toEqual({ error: { code: 'AI_PROVIDER_UNAVAILABLE', message: 'AI 服务暂时无法完成请求，请稍后重试。' } })
  })

  it('rejects a third concurrent request before the provider call', async () => {
    let resolveCompletion!: (value: unknown) => void
    mockCompletionCreate.mockReturnValue(new Promise(resolve => { resolveCompletion = resolve }))
    const request = () => new Request('https://reader.deline.top/api/ai/chat/completions', {
      method: 'POST',
      headers: { 'x-real-ip': '198.51.100.31' },
      body: JSON.stringify({ model: 'deepseek-v4-flash-0731', messages: [{ role: 'user', content: 'hello' }] }),
    })
    const first = POST(request())
    const second = POST(request())
    await Promise.resolve()
    const third = await POST(request())
    expect(third.status).toBe(429)
    expect(mockCompletionCreate).toHaveBeenCalledTimes(2)
    resolveCompletion({ choices: [{ message: { content: 'ok' } }] })
    await Promise.all([first, second])
  })
})
