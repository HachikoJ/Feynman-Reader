export class RequestBodyError extends Error {
  readonly status: 400 | 413

  constructor(message: string, status: 400 | 413) {
    super(message)
    this.name = 'RequestBodyError'
    this.status = status
  }
}

/** Read JSON with a byte limit that also applies when Content-Length is absent. */
export async function readJsonBody<T>(request: Request, maxBytes: number): Promise<T> {
  const declaredLength = Number(request.headers.get('content-length') || '')
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new RequestBodyError(`请求体超过 ${Math.ceil(maxBytes / 1024)} KB 限制。`, 413)
  }

  const body = request.body
  let text: string
  if (!body) {
    text = await request.text()
  } else {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel()
          throw new RequestBodyError(`请求体超过 ${Math.ceil(maxBytes / 1024)} KB 限制。`, 413)
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new RequestBodyError('请求体不是有效的 UTF-8 JSON。', 400)
    }
  }

  try {
    return JSON.parse(text) as T
  } catch {
    throw new RequestBodyError('请求体必须是有效 JSON。', 400)
  }
}

export function requestBodyErrorResponse(error: unknown): { status: 400 | 413; message: string } | null {
  if (!(error instanceof RequestBodyError)) return null
  return { status: error.status, message: error.message }
}
