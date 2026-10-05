/** @jest-environment node */

import { readJsonBody, RequestBodyError } from '../requestBody'

describe('readJsonBody', () => {
  it('rejects a declared oversized body before reading it', async () => {
    const request = new Request('https://reader.deline.top/api/auth/password/login', {
      method: 'POST',
      headers: { 'content-length': '20000' },
      body: '{}',
    })

    await expect(readJsonBody(request, 16 * 1024)).rejects.toMatchObject({ status: 413 })
  })

  it('rejects chunked bodies after the accumulated bytes cross the limit', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"ok":"'))
        controller.enqueue(new Uint8Array(20_000).fill(65))
        controller.close()
      },
    })
    const request = new Request('https://reader.deline.top/api/auth/password/login', { method: 'POST', body, duplex: 'half' } as RequestInit)

    await expect(readJsonBody(request, 16 * 1024)).rejects.toMatchObject({ status: 413 })
  })

  it('returns parsed JSON and rejects malformed JSON', async () => {
    await expect(readJsonBody<{ ok: boolean }>(new Request('https://reader.deline.top', { method: 'POST', body: '{"ok":true}' }), 1024))
      .resolves.toEqual({ ok: true })
    await expect(readJsonBody(new Request('https://reader.deline.top', { method: 'POST', body: '{' }), 1024))
      .rejects.toBeInstanceOf(RequestBodyError)
  })
})
