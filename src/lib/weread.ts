import {
  dedupeImportedHighlights,
  ImportAdapterError,
  MAX_IMPORT_HIGHLIGHTS,
  type ImportBookCandidate,
  type ImportedHighlight
} from './importAdapters'

/** Official protocol documented at Tencent/WeChatReading/skills/SKILL.md. */
export const WEREAD_SKILL_VERSION = '1.0.5'
const MAX_PAGES = 20

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function identifier(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value)
}

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value * 1000 : undefined
}

function more(value: unknown): boolean {
  return value === 1 || value === true
}

async function requestWeRead(
  apiKey: string,
  payload: JsonObject,
  signal?: AbortSignal
): Promise<JsonObject> {
  if (!/^wrk-[\x21-\x7e]+$/.test(apiKey.trim()) || apiKey.trim().length > 512) {
    throw new ImportAdapterError('请填写微信读书官方提供的 wrk- 开头 API Key。')
  }
  const response = await fetch('/api/import/weread/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    body: JSON.stringify({ apiKey: apiKey.trim(), ...payload }),
    signal
  })
  const result = object(await response.json())
  if (!response.ok) {
    throw new ImportAdapterError(text(result.error) || '微信读书暂时无法读取，请稍后重试。', response.status)
  }
  return result
}

export async function fetchWeReadBooks(options: {
  apiKey: string
  signal?: AbortSignal
}): Promise<ImportBookCandidate[]> {
  const books = new Map<string, ImportBookCandidate>()
  const cursors = new Set<number>()
  let lastSort: number | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await requestWeRead(options.apiKey, {
      apiName: '/user/notebooks',
      ...(lastSort !== undefined ? { lastSort } : {})
    }, options.signal)
    if (!Array.isArray(result.books)) throw new ImportAdapterError('微信读书笔记本数据格式发生变化，请稍后重试。')
    for (const value of result.books) {
      const row = object(value)
      const book = object(row.book)
      const externalId = identifier(row.bookId)
      const title = text(book.title)
      const highlightCount = Math.max(0, Number(row.noteCount) || 0) + Math.max(0, Number(row.reviewCount) || 0)
      if (externalId && title && highlightCount > 0) {
        books.set(externalId, {
          externalId,
          title,
          ...(text(book.author) ? { author: text(book.author) } : {}),
          highlightCount,
          highlights: []
        })
      }
    }
    if (!more(result.hasMore)) return Array.from(books.values())
    const next = object(result.books[result.books.length - 1]).sort
    if (typeof next !== 'number' || !Number.isFinite(next) || cursors.has(next)) {
      throw new ImportAdapterError('微信读书分页未能继续，请稍后重试或使用导出笔记导入。')
    }
    cursors.add(next)
    lastSort = next
  }
  throw new ImportAdapterError('微信读书笔记本超过单次读取范围，请使用导出笔记分批导入。')
}

export async function fetchWeReadBookHighlights(options: {
  apiKey: string
  book: ImportBookCandidate
  signal?: AbortSignal
}): Promise<ImportBookCandidate> {
  const result = await requestWeRead(options.apiKey, {
    apiName: '/book/bookmarklist', bookId: options.book.externalId
  }, options.signal)
  if (!Array.isArray(result.updated)) throw new ImportAdapterError('微信读书划线数据格式发生变化，请稍后重试。')
  const chapters = new Map<string, string>()
  for (const value of Array.isArray(result.chapters) ? result.chapters : []) {
    const chapter = object(value)
    chapters.set(identifier(chapter.chapterUid), text(chapter.title))
  }
  const highlights: ImportedHighlight[] = []
  for (const value of result.updated) {
    const item = object(value)
    const quote = text(item.markText)
    if (!quote || item.type === 0) continue
    highlights.push({
      quote,
      ...(chapters.get(identifier(item.chapterUid)) ? { chapterTitle: chapters.get(identifier(item.chapterUid)) } : {}),
      ...(text(item.range) ? { location: text(item.range) } : {}),
      ...(timestamp(item.createTime) ? { highlightedAt: timestamp(item.createTime) } : {})
    })
  }
  const reviewIds = new Set<string>()
  const cursors = new Set<number>()
  let synckey = 0
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const reviews = await requestWeRead(options.apiKey, {
      apiName: '/review/list/mine', bookId: options.book.externalId, synckey
    }, options.signal)
    if (!Array.isArray(reviews.reviews)) throw new ImportAdapterError('微信读书想法数据格式发生变化，请稍后重试。')
    for (const value of reviews.reviews) {
      const review = object(object(value).review)
      const id = identifier(review.reviewId)
      const note = text(review.content)
      if (!note || (id && reviewIds.has(id))) continue
      if (id) reviewIds.add(id)
      const quote = text(review.abstract)
      const chapterTitle = chapters.get(identifier(review.chapterUid)) || text(review.chapterName)
      highlights.push({
        note,
        ...(quote ? { quote } : {}),
        ...(chapterTitle ? { chapterTitle } : {}),
        ...(text(review.range) ? { location: text(review.range) } : {}),
        ...(timestamp(review.createTime) ? { highlightedAt: timestamp(review.createTime) } : {})
      })
    }
    if (!more(reviews.hasMore)) {
      const unique = dedupeImportedHighlights(highlights)
      if (unique.length > MAX_IMPORT_HIGHLIGHTS) {
        throw new ImportAdapterError(`该书超过单次 ${MAX_IMPORT_HIGHLIGHTS} 条划线 / 想法的导入范围，请使用导出笔记分批导入。`)
      }
      return { ...options.book, highlightCount: unique.length, highlights: unique }
    }
    const next = reviews.synckey
    if (typeof next !== 'number' || !Number.isFinite(next) || next === synckey || cursors.has(next)) {
      throw new ImportAdapterError('微信读书想法分页未能继续，请稍后重试或使用导出笔记导入。')
    }
    cursors.add(next)
    synckey = next
  }
  throw new ImportAdapterError('微信读书想法超过单次读取范围，请使用导出笔记分批导入。')
}
