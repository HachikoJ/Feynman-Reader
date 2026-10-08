/** @jest-environment node */

import {
  acquireAiRequest,
  estimateAiTokens,
  releaseAiRequest,
  resetAiRequestLimitsForTests,
  validateAiRequest,
} from '../aiRequestGuard'

const payload = (overrides: Record<string, unknown> = {}) => ({
  model: 'deepseek-v4-flash-0731',
  messages: [{ role: 'user', content: 'Explain this safely.' }],
  ...overrides,
})

describe('AI request guard', () => {
  const request = () => new Request('https://reader.deline.top/api/ai/chat/completions', {
    method: 'POST',
    headers: { 'x-real-ip': '198.51.100.30' },
    body: '{}',
  })

  beforeEach(() => resetAiRequestLimitsForTests())

  it('enforces provider model, message, stream and parameter allowlists', () => {
    expect(validateAiRequest(payload({ model: 'gpt-4o' }), 'tokendance')).toMatchObject({ status: 400 })
    expect(validateAiRequest(payload({ stream: true }), 'tokendance')).toMatchObject({ status: 400 })
    expect(validateAiRequest(payload({ unexpected: 'value' }), 'tokendance')).toMatchObject({ status: 400 })
    expect(validateAiRequest(payload({ response_format: { type: 'text' } }), 'tokendance')).toMatchObject({ status: 400 })
    expect(validateAiRequest(payload({ max_tokens: 8001 }), 'tokendance')).toMatchObject({ status: 400 })
  })

  it('caps aggregate message content and accepts only text multimodal parts', () => {
    expect(validateAiRequest(payload({ messages: Array.from({ length: 5 }, () => ({ role: 'user', content: 'x'.repeat(60_000) })) }), 'tokendance')).toMatchObject({ status: 413 })
    expect(validateAiRequest(payload({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: {} }] }] }), 'tokendance')).toMatchObject({ status: 400 })
    expect(validateAiRequest(payload({ messages: [{ role: 'user', content: [{ type: 'text', text: 'safe' }] }] }), 'tokendance')).toMatchObject({ model: 'deepseek-v4-flash-0731' })
  })

  it.each(['tokendance', 'deepseek'] as const)('preserves disabled thinking for %s', provider => {
    const model = provider === 'deepseek' ? 'deepseek-v4-flash' : 'deepseek-v4-flash-0731'
    expect(validateAiRequest(payload({ model, thinking: { type: 'disabled' } }), provider))
      .toMatchObject({ model, thinking: { type: 'disabled' }, stream: false })
  })

  it.each([null, 'disabled', [], {}, { type: 'enabled' }, { type: 'disabled', budget_tokens: 1000 }])(
    'rejects invalid or unsupported thinking settings: %p', thinking => {
      expect(validateAiRequest(payload({ thinking }), 'tokendance')).toMatchObject({ status: 400 })
    }
  )

  it('limits concurrent user requests and releases the slot', () => {
    const valid = validateAiRequest(payload(), 'tokendance')
    if ('status' in valid) throw new Error('test payload must be valid')
    const estimated = estimateAiTokens(valid)
    expect(acquireAiRequest(request(), 'user-1', estimated).allowed).toBe(true)
    expect(acquireAiRequest(request(), 'user-1', estimated).allowed).toBe(true)
    expect(acquireAiRequest(request(), 'user-1', estimated).allowed).toBe(false)
    releaseAiRequest(request(), 'user-1')
    expect(acquireAiRequest(request(), 'user-1', estimated).allowed).toBe(true)
  })
})
