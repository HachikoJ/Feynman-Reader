import { fetchWeReadBooks, fetchWeReadBookHighlights } from '../weread'

const apiKey = 'wrk-test-key'
const book = { externalId: '12345', title: '测试书', author: '作者', highlights: [] }
const originalFetch = global.fetch

function reply(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('official WeChat Reading import', () => {
  afterEach(() => { global.fetch = originalFetch })

  it('uses official notebook cursors and excludes bookmark-only entries', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(reply({ books: [
        { bookId: '12345', book: { title: '测试书', author: '作者' }, noteCount: 2, reviewCount: 1, bookmarkCount: 6, sort: 100 },
        { bookId: 'no-text', book: { title: '仅书签' }, noteCount: 0, reviewCount: 0, bookmarkCount: 7, sort: 90 }
      ], hasMore: 1 }))
      .mockResolvedValueOnce(reply({ books: [
        { bookId: 'second', book: { title: '第二本书' }, noteCount: 1, reviewCount: 0, sort: 80 }
      ], hasMore: 0 }))
    global.fetch = fetchMock

    expect(await fetchWeReadBooks({ apiKey })).toEqual([
      { ...book, highlightCount: 3 },
      { externalId: 'second', title: '第二本书', highlightCount: 1, highlights: [] }
    ])
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ apiKey, apiName: '/user/notebooks', lastSort: 90 })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/import/weread/')
  })

  it('preserves original highlights, personal thoughts, chapter names and timestamps', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(reply({
        updated: [
          { type: 1, markText: '划线原文', chapterUid: 1, range: '10-20', createTime: 1700000000 },
          { type: 0, markText: '不应作为划线导入的书签' }
        ],
        chapters: [{ chapterUid: 1, title: '第一章' }]
      }))
      .mockResolvedValueOnce(reply({ reviews: [
        { review: { reviewId: 'r1', content: '我的理解', abstract: '划线原文', chapterUid: 1, range: '10-20', createTime: 1700000001 } }
      ], hasMore: 1, synckey: 23 }))
      .mockResolvedValueOnce(reply({ reviews: [
        { review: { reviewId: 'r1', content: '我的理解', abstract: '划线原文', chapterUid: 1 } },
        { review: { reviewId: 'r2', content: '整本书的想法' } }
      ], hasMore: 0 }))

    const imported = await fetchWeReadBookHighlights({ apiKey, book })
    expect(imported.highlights).toEqual([
      { quote: '划线原文', chapterTitle: '第一章', location: '10-20', highlightedAt: 1700000000000 },
      { quote: '划线原文', note: '我的理解', chapterTitle: '第一章', location: '10-20', highlightedAt: 1700000001000 },
      { note: '整本书的想法' }
    ])
    expect(imported.highlightCount).toBe(3)
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[2][1].body)).toMatchObject({ apiName: '/review/list/mine', synckey: 23 })
  })

  it('fails repeated notebook cursors instead of silently returning incomplete results', async () => {
    global.fetch = jest.fn().mockImplementation(async () => reply({ books: [{ bookId: '1', book: { title: '书' }, noteCount: 1, sort: 100 }], hasMore: 1 }))
    await expect(fetchWeReadBooks({ apiKey })).rejects.toThrow('分页未能继续')
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('fails repeated review cursors instead of importing partial personal notes', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(reply({ updated: [], chapters: [] }))
      .mockResolvedValue(reply({ reviews: [], hasMore: 1, synckey: 0 }))
    await expect(fetchWeReadBookHighlights({ apiKey, book })).rejects.toThrow('想法分页未能继续')
  })

  it('reports the per-import limit without silently dropping notes', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(reply({ updated: Array.from({ length: 501 }, (_, i) => ({ markText: `原文 ${i}`, type: 1 })) }))
      .mockResolvedValueOnce(reply({ reviews: [], hasMore: 0 }))
    await expect(fetchWeReadBookHighlights({ apiKey, book })).rejects.toThrow('500 条')
  })

  it('rejects malformed keys before any request and propagates readable errors', async () => {
    global.fetch = jest.fn()
    await expect(fetchWeReadBooks({ apiKey: 'cookie-secret' })).rejects.toThrow('wrk-')
    expect(global.fetch).not.toHaveBeenCalled()
    global.fetch = jest.fn().mockResolvedValue(reply({ error: '登录后才能读取并导入微信读书笔记。' }, 401))
    await expect(fetchWeReadBooks({ apiKey })).rejects.toMatchObject({ status: 401 })
  })

  it('propagates cancellation without returning a partial import', async () => {
    const controller = new AbortController()
    controller.abort()
    const failure = new DOMException('Aborted', 'AbortError')
    global.fetch = jest.fn().mockRejectedValue(failure)
    await expect(fetchWeReadBooks({ apiKey, signal: controller.signal })).rejects.toBe(failure)
    expect((global.fetch as jest.Mock).mock.calls[0][1].signal).toBe(controller.signal)
  })
})
