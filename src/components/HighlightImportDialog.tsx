'use client'

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Language } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import {
  HighlightExportFormat,
  ImportAdapterKind,
  ImportAdapterError,
  ImportBookCandidate,
  ImportedHighlight,
  MAX_IMPORT_HIGHLIGHTS,
  PLATFORM_CAPABILITIES,
  PLATFORM_CAPABILITY_GROUP_ORDER,
  findMatchingBook,
  fetchReadwiseBooks,
  fetchZoteroBookCandidates,
  getPlatformCapability,
  importedHighlightKey,
  parseHighlightExportCandidates,
  toImportedNoteRecords
} from '@/lib/importAdapters'
import { addBook, flushPendingStoreWrites, getBook, getBooks, reloadBookFromPersistence, updateBook } from '@/lib/store'
import { MAX_NOTE_LENGTH } from '@/lib/dataLimits'
import { fetchWeReadBooks, fetchWeReadBookHighlights } from '@/lib/weread'
import AppIcon from './AppIcon'
import { keepTaskDialogFocus, useTaskDialogFocus } from './useTaskDialogFocus'
import overlayStyles from './ReaderTaskOverlay.module.css'
import { useAccountAccess } from './AuthGuard'

interface Props {
  lang: Language
  /** 指定目标书籍时（例如从阅读页进入）跳过选书步骤。 */
  targetBookId?: string
  onImported?: (bookId: string, importedCount: number) => void
  onClose: () => void
}

type ImportTab = 'api' | 'text' | 'platforms'

type SourceKind = 'weread' | 'readwise' | 'zotero' | 'export'

const MAX_EXPORT_FILE_BYTES = 5 * 1024 * 1024

const TEXT_FORMATS: {
  value: HighlightExportFormat
  zh: string
  en: string
  hintZh: string
  hintEn: string
  /** 对应平台支持说明里的条目，用于展示官方导出步骤与链接。 */
  platformId?: string
}[] = [
  { value: 'wechat', zh: '微信读书', en: 'WeChat Reading', hintZh: '「我 → 笔记 → 导出笔记」的 TXT 内容', hintEn: 'TXT from “Me → Notes → Export notes”', platformId: 'wechat-reading' },
  { value: 'kindle', zh: 'Kindle', en: 'Kindle', hintZh: 'Notebook 导出或 My Clippings.txt', hintEn: 'Notebook export or My Clippings.txt', platformId: 'kindle' },
  { value: 'appleBooks', zh: 'Apple Books', en: 'Apple Books', hintZh: 'App 内分享出的引号笔记文本', hintEn: 'Quoted note text shared from the app', platformId: 'apple-books' },
  { value: 'markdown', zh: 'Markdown', en: 'Markdown', hintZh: '> 原文，- 笔记，## 章节', hintEn: '> quote, - note, ## chapter' },
  { value: 'csv', zh: 'CSV', en: 'CSV', hintZh: '表头含 quote / note / chapter', hintEn: 'Header with quote / note / chapter' },
  { value: 'plain', zh: '纯文本', en: 'Plain text', hintZh: '空行分段的段落各算一条划线', hintEn: 'Each blank-line separated paragraph becomes a highlight' }
]

function kindLabel(kind: string, lang: Language): string {
  if (kind === 'api') return lang === 'zh' ? '官方 API' : 'Official API'
  if (kind === 'export') return lang === 'zh' ? '官方导出导入' : 'Official export'
  return lang === 'zh' ? '暂不接入' : 'Not supported'
}

function kindClass(kind: string): string {
  if (kind === 'api') return 'bg-[var(--status-success-bg,rgba(22,163,74,0.14))] text-[var(--status-success-fg,#15803d)]'
  if (kind === 'export') return 'bg-[var(--accent)]/15 text-[var(--accent)]'
  return 'bg-[var(--status-danger-bg,rgba(220,38,38,0.1))] text-[var(--status-danger-fg,#b91c1c)]'
}

function groupTitle(kind: ImportAdapterKind, lang: Language): string {
  if (kind === 'api') return lang === 'zh' ? '官方 API 直连' : 'Official APIs'
  if (kind === 'export') return lang === 'zh' ? '官方导出导入' : 'Official exports'
  return lang === 'zh' ? '暂不接入' : 'Not integrated'
}

function normalizeKey(value: string | undefined): string {
  return (value || '').replace(/\s+/g, ' ').trim()
}

function zhBookTitle(value: string): string {
  const title = value.trim()
  return /^《.+》$/.test(title) ? title : `《${title}》`
}

export default function HighlightImportDialog({ lang, targetBookId, onImported, onClose }: Props) {
  const { isAuthenticated, requestLogin } = useAccountAccess()
  const id = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<ImportTab>('api')
  const [books, setBooks] = useState(() => getBooks())
  const [targetId, setTargetId] = useState(targetBookId || '')
  const [pending, setPending] = useState<ImportedHighlight[]>([])
  const [sourceKind, setSourceKind] = useState<SourceKind | null>(null)
  const [sourceLabel, setSourceLabel] = useState('')
  const [bookTitle, setBookTitle] = useState('')
  const [bookAuthor, setBookAuthor] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)

  const [weReadKey, setWeReadKey] = useState('')
  const [weReadBooks, setWeReadBooks] = useState<ImportBookCandidate[]>([])
  const [weReadLoading, setWeReadLoading] = useState<'books' | 'highlights' | null>(null)
  const weReadAbortRef = useRef<AbortController | null>(null)

  // Readwise
  const [readwiseToken, setReadwiseToken] = useState('')
  const [readwiseQuery, setReadwiseQuery] = useState('')
  const [readwiseBooks, setReadwiseBooks] = useState<ImportBookCandidate[]>([])
  const [readwiseLoading, setReadwiseLoading] = useState(false)

  // Zotero
  const [zoteroKey, setZoteroKey] = useState('')
  const [zoteroUserId, setZoteroUserId] = useState('')
  const [zoteroLoading, setZoteroLoading] = useState(false)
  const [zoteroBooks, setZoteroBooks] = useState<ImportBookCandidate[]>([])

  // 导入文本（笔记来源 + 粘贴 / 上传）
  const [textFormat, setTextFormat] = useState<HighlightExportFormat>('wechat')
  const [rawText, setRawText] = useState('')
  const [parsing, setParsing] = useState(false)
  const [textBooks, setTextBooks] = useState<ImportBookCandidate[]>([])

  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importInFlightRef = useRef(false)

  const handleClose = () => {
    if (importInFlightRef.current) return
    abortRef.current?.abort()
    weReadAbortRef.current?.abort()
    onClose()
  }

  useTaskDialogFocus(dialogRef)

  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (importInFlightRef.current) return
      event.preventDefault()
      abortRef.current?.abort()
      weReadAbortRef.current?.abort()
      onClose()
    }
    window.addEventListener('keydown', handleWindowKeyDown)
    return () => window.removeEventListener('keydown', handleWindowKeyDown)
  }, [onClose])

  useEffect(() => () => {
    abortRef.current?.abort()
    weReadAbortRef.current?.abort()
  }, [])

  const targetBook = useMemo(() => books.find(book => book.id === targetId), [books, targetId])

  const selectedTextSource = useMemo(
    () => getPlatformCapability(TEXT_FORMATS.find(item => item.value === textFormat)?.platformId || ''),
    [textFormat]
  )

  const resetPending = () => {
    setPending([])
    setSourceKind(null)
    setSourceLabel('')
    setBookTitle('')
    setBookAuthor('')
  }

  const selectCandidate = (candidate: ImportBookCandidate, kind: SourceKind, label: string) => {
    const explicitTarget = targetBookId ? books.find(book => book.id === targetBookId) : undefined
    const matched = explicitTarget || findMatchingBook(books, candidate.title, candidate.author)
    setError(null)
    setPending(candidate.highlights)
    setSourceKind(kind)
    setSourceLabel(label)
    setBookTitle(candidate.title)
    setBookAuthor(candidate.author || '')
    setTargetId(matched?.id || '')
    setNotice(lang === 'zh'
      ? `已读取 ${candidate.highlights.length} 条划线 / 笔记，${matched ? `将自动关联到${zhBookTitle(matched.name)}` : candidate.title ? `书架中未找到对应书籍，将新建${zhBookTitle(candidate.title)}` : '请补充书名后导入'}。`
      : `Loaded ${candidate.highlights.length} highlights/notes. ${matched ? `They will be linked to “${matched.name}”` : candidate.title ? `No matching book was found; “${candidate.title}” will be created` : 'Enter the book title before importing'}.`)
  }

  const handleError = (value: unknown, fallback: string) => {
    if (value instanceof ImportAdapterError) {
      setError(value.message)
      return
    }
    logger.error('Highlight import failed:', value)
    setError(value instanceof Error && value.message ? value.message : fallback)
  }

  const handleWeRead = async (candidate?: ImportBookCandidate) => {
    if (weReadLoading || importing) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后可读取微信读书笔记并导入自己的书架。' : 'Sign in to read your WeChat Reading notes and import them into your library.')
      return
    }
    setError(null)
    setNotice(null)
    weReadAbortRef.current?.abort()
    const controller = new AbortController()
    weReadAbortRef.current = controller
    setWeReadLoading(candidate ? 'highlights' : 'books')
    try {
      if (candidate) {
        const result = await fetchWeReadBookHighlights({ apiKey: weReadKey, book: candidate, signal: controller.signal })
        if (controller.signal.aborted) return
        if (!result.highlights.length) {
          setNotice(lang === 'zh' ? '这本书暂无可导入的划线或想法。' : 'This book has no highlights or thoughts to import.')
          return
        }
        selectCandidate(result, 'weread', result.title)
      } else {
        const result = await fetchWeReadBooks({ apiKey: weReadKey, signal: controller.signal })
        if (controller.signal.aborted) return
        setWeReadBooks(result)
        setNotice(lang === 'zh'
          ? (result.length ? `已读取 ${result.length} 本有笔记的书，选择一本查看划线和想法。` : '微信读书中暂无有划线或想法的书籍。')
          : (result.length ? `Found ${result.length} books with notes. Choose one to load its highlights and thoughts.` : 'No books with highlights or thoughts were found in WeChat Reading.'))
      }
    } catch (loadError) {
      if (!controller.signal.aborted) handleError(loadError, lang === 'zh' ? '微信读书读取失败，请稍后重试。' : 'Reading WeChat Reading failed. Please try again.')
    } finally {
      if (weReadAbortRef.current === controller) {
        weReadAbortRef.current = null
        setWeReadLoading(null)
      }
    }
  }

  const handleLoadReadwise = async () => {
    if (readwiseLoading) return
    setError(null)
    setNotice(null)
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setReadwiseLoading(true)
    try {
      const result = await fetchReadwiseBooks({
        token: readwiseToken,
        query: readwiseQuery,
        signal: controller.signal
      })
      if (abortRef.current !== controller) return
      setReadwiseBooks(result)
      if (result.length === 0) {
        setNotice(lang === 'zh' ? '没有找到匹配的书籍或划线。' : 'No matching books or highlights were found.')
      }
    } catch (loadError) {
      if (abortRef.current !== controller) return
      handleError(loadError, lang === 'zh' ? 'Readwise 读取失败，请检查网络后重试。' : 'Reading Readwise failed. Check your connection and retry.')
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setReadwiseLoading(false)
      }
    }
  }

  const handleSelectReadwiseBook = (candidate: ImportBookCandidate) => {
    if (candidate.highlights.length === 0) {
      setError(lang === 'zh' ? '这本书在 Readwise 里还没有划线。' : 'This book has no highlights in Readwise yet.')
      return
    }
    selectCandidate(candidate, 'readwise', candidate.title)
  }

  const handleLoadZotero = async () => {
    if (zoteroLoading) return
    setError(null)
    setNotice(null)
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setZoteroLoading(true)
    try {
      const candidates = await fetchZoteroBookCandidates({
        apiKey: zoteroKey,
        userId: zoteroUserId,
        signal: controller.signal
      })
      if (abortRef.current !== controller) return
      if (candidates.length === 0) {
        setNotice(lang === 'zh' ? '这个账号下没有找到批注。' : 'No annotations were found for this account.')
        return
      }
      setZoteroBooks(candidates)
      if (candidates.length === 1) {
        selectCandidate(candidates[0], 'zotero', candidates[0].title || 'Zotero')
      } else {
        resetPending()
        setNotice(lang === 'zh'
          ? `识别到 ${candidates.length} 本文档，请选择要导入的书籍。`
          : `Found ${candidates.length} documents. Choose a book to import.`)
      }
    } catch (loadError) {
      if (abortRef.current !== controller) return
      handleError(loadError, lang === 'zh' ? 'Zotero 读取失败，请检查网络后重试。' : 'Reading Zotero failed. Check your connection and retry.')
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setZoteroLoading(false)
      }
    }
  }

  const handleText = (text: string, label: string) => {
    setError(null)
    setNotice(null)
    const candidates = parseHighlightExportCandidates(text, textFormat)
    if (candidates.length === 0) {
      setPending([])
      setError(lang === 'zh'
        ? '没有解析到划线或笔记，请确认导出格式与所选的平台一致。'
        : 'No highlights or notes were parsed. Make sure the export format matches the selected platform.')
      return
    }
    setTextBooks(candidates)
    if (candidates.length === 1) {
      selectCandidate(candidates[0], 'export', label)
    } else {
      resetPending()
      setNotice(lang === 'zh'
        ? `识别到 ${candidates.length} 本书的笔记，请逐本选择并导入。`
        : `Found notes for ${candidates.length} books. Choose and import one book at a time.`)
    }
  }

  const handleTextFile = async (file: File) => {
    if (file.size > MAX_EXPORT_FILE_BYTES) {
      setError(lang === 'zh'
        ? `导出文件请控制在 ${Math.round(MAX_EXPORT_FILE_BYTES / 1024 / 1024)}MB 以内。`
        : `Keep the export file under ${Math.round(MAX_EXPORT_FILE_BYTES / 1024 / 1024)}MB.`)
      return
    }
    setParsing(true)
    try {
      const text = await file.text()
      handleText(text, file.name)
    } catch (readError) {
      handleError(readError, lang === 'zh' ? '读取文件失败，请重试。' : 'Reading the file failed. Please retry.')
    } finally {
      setParsing(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleImport = async () => {
    if (importInFlightRef.current) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh'
        ? '登录后才能把外部划线导入书架并用于费曼练习。'
        : 'Sign in to import highlights into your library for Feynman practice.')
      return
    }
    if (!targetId && !bookTitle.trim()) {
      setError(lang === 'zh' ? '未能从笔记中识别书名，请先填写书名。' : 'The book title could not be detected. Enter it before importing.')
      return
    }
    let book = targetId ? getBook(targetId) : undefined
    if (targetId && !book) {
      setError(lang === 'zh' ? '目标书籍不存在，请重新选择。' : 'The target book no longer exists. Please choose again.')
      setBooks(getBooks())
      return
    }
    if (pending.length === 0) {
      setError(lang === 'zh' ? '请先解析或拉取划线。' : 'Parse or fetch highlights first.')
      return
    }

    importInFlightRef.current = true
    setImporting(true)
    setError(null)
    setNotice(null)
    let affectedBookId = targetId
    try {
      if (book?._summaryOnly) {
        book = await reloadBookFromPersistence(book.id)
        if (!book) throw new Error('BOOK_NOT_FOUND_AFTER_RELOAD')
      }
      const existing = new Set((book?.noteRecords || [])
        .filter(record => record.source === 'import')
        .map(record => {
          const quote = normalizeKey(record.quote)
          const content = normalizeKey(record.content)
          return importedHighlightKey({
            quote,
            note: quote && content === quote ? '' : content,
            chapterTitle: normalizeKey(record.chapterTitle),
          })
        }))
      const fresh = pending.filter(highlight => {
        const key = importedHighlightKey(highlight)
        if (key === '\u0000\u0000') return false
        if (existing.has(key)) return false
        existing.add(key)
        return true
      })
      if (fresh.length === 0) {
        setNotice(lang === 'zh'
          ? '这些划线都已经在这本书里了，无需重复导入。'
          : 'These highlights are already in this book; nothing to import.')
        return
      }

      const records = toImportedNoteRecords(fresh, {
        chapters: book?.chapters,
        maxRecords: MAX_IMPORT_HIGHLIGHTS
      }).map(record => ({
        ...record,
        content: record.content.slice(0, MAX_NOTE_LENGTH),
        ...(record.quote ? { quote: record.quote.slice(0, MAX_NOTE_LENGTH) } : {})
      }))
      if (records.length === 0) {
        setError(lang === 'zh' ? '没有可导入的划线，请检查内容后重试。' : 'No importable highlights were found.')
        return
      }

      const savedBook = book || addBook(
        bookTitle.trim(),
        bookAuthor.trim() || undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        records
      )
      affectedBookId = savedBook.id
      if (book) updateBook(book.id, { noteRecords: [...book.noteRecords, ...records] })
      await flushPendingStoreWrites()
      const persisted = getBook(savedBook.id)
      if (persisted) setBooks(getBooks())
      setNotice(lang === 'zh'
        ? `已把 ${records.length} 条划线 / 笔记${book ? '关联并导入' : '导入新书'}${zhBookTitle(savedBook.name)}，可在「我的笔记」里查看。`
        : `Imported ${records.length} highlights/notes into ${book ? '' : 'new book '}“${savedBook.name}”. Open Notes to review them.`)
      resetPending()
      onClose()
      onImported?.(savedBook.id, records.length)
    } catch (importError) {
      if (affectedBookId) await reloadBookFromPersistence(affectedBookId).catch(() => undefined)
      setBooks(getBooks())
      logger.error('Highlight import save failed:', importError)
      setError(lang === 'zh'
        ? '导入保存失败，原有数据未改动，请稍后重试。'
        : 'Saving the import failed. Existing data was left untouched; please retry.')
    } finally {
      importInFlightRef.current = false
      setImporting(false)
    }
  }

  const tabs: { key: ImportTab; label: string; icon: Parameters<typeof AppIcon>[0]['name'] }[] = [
    { key: 'api', label: lang === 'zh' ? '官方 API' : 'Official API', icon: 'key' },
    { key: 'text', label: lang === 'zh' ? '导入文本' : 'Import text', icon: 'clipboard' },
    { key: 'platforms', label: lang === 'zh' ? '平台支持说明' : 'Platform support', icon: 'info' }
  ]

  return (
    <div className={`modal-overlay ${overlayStyles.backdrop}`} onClick={handleClose}>
      <div
        ref={dialogRef}
        className={`modal-content product-dialog ${overlayStyles.dialog}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.stopPropagation()
            handleClose()
          }
          keepTaskDialogFocus(event)
        }}
      >
        <div className="product-dialog-header">
          <div className="product-dialog-title">
            <span className="product-dialog-title-icon"><AppIcon name="note" size={19} /></span>
            <div>
              <h2 id={`${id}-title`}>{lang === 'zh' ? '导入笔记' : 'Import notes'}</h2>
              <p id={`${id}-description`}>{lang === 'zh'
                ? '把其他阅读器里的划线和笔记导入书架，与站内阅读一起用于费曼练习'
                : 'Bring highlights and notes from other readers into your library for Feynman practice'}</p>
            </div>
          </div>
          <button type="button" onClick={handleClose} disabled={importing} className="icon-button shrink-0" aria-label={lang === 'zh' ? '关闭导入窗口' : 'Close import dialog'}>
            <AppIcon name="close" size={20} />
          </button>
        </div>

        <div className="product-dialog-body">
          <div
            className={overlayStyles.methodSwitch}
            style={{ '--import-tab-index': tabs.findIndex(item => item.key === tab) } as CSSProperties}
            role="group"
            aria-label={lang === 'zh' ? '导入方式' : 'Import method'}
          >
            {tabs.map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  weReadAbortRef.current?.abort()
                  weReadAbortRef.current = null
                  setWeReadLoading(null)
                  setTab(item.key)
                }}
                aria-pressed={tab === item.key}
                className={overlayStyles.methodButton}
              >
                <AppIcon name={item.icon} size={16} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {tab === 'api' && (
            <div className="space-y-4">
              <div className="product-dialog-callout rounded-lg p-3 text-xs leading-5">
                {lang === 'zh'
                  ? '支持微信读书、Readwise 与 Zotero 官方 API。也可通过「导入文本」粘贴或上传其他阅读器导出的笔记。'
                  : 'Connect through official WeChat Reading, Readwise, and Zotero APIs, or use “Import text” for notes exported from other readers.'}
              </div>

              <div className="product-dialog-section">
                <label htmlFor="weread-api-key" className="product-dialog-label">{lang === 'zh' ? '微信读书 API Key' : 'WeChat Reading API key'}</label>
                <p className="mb-2 text-xs leading-5 text-[var(--text-secondary)]">{lang === 'zh'
                  ? '读取你自己的划线和想法，按书籍预览后导入。Key 仅在本次窗口使用，经本站服务器转发到微信读书官方接口。'
                  : 'Read your own highlights and thoughts, then preview a book before importing. The key is used for this dialog only and forwarded through this server to the official API.'}</p>
                <a href="https://weread.qq.com/r/weread-skills" target="_blank" rel="noopener noreferrer" className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-[var(--accent)]">
                  {lang === 'zh' ? '获取微信读书官方 API Key' : 'Get an official WeChat Reading API key'}
                  <AppIcon name="externalLink" size={14} />
                </a>
                <input
                  id="weread-api-key"
                  type="password"
                  value={weReadKey}
                  onChange={event => {
                    weReadAbortRef.current?.abort()
                    weReadAbortRef.current = null
                    setWeReadLoading(null)
                    setWeReadKey(event.target.value)
                    setWeReadBooks([])
                    setError(null)
                    setNotice(null)
                    if (sourceKind === 'weread') resetPending()
                  }}
                  disabled={importing}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={512}
                  placeholder="wrk-…"
                  className="input-field min-h-11 w-full"
                />
                <button type="button" onClick={() => void handleWeRead()} disabled={Boolean(weReadLoading) || importing || !weReadKey.trim()} className="btn-secondary product-dialog-action mt-3 min-h-11 disabled:opacity-50">
                  <AppIcon name="refresh" size={16} />
                  {weReadLoading === 'books' ? (lang === 'zh' ? '正在读取书籍…' : 'Loading books…') : (lang === 'zh' ? '读取我的微信读书笔记' : 'Load my WeChat Reading notes')}
                </button>
                {weReadLoading === 'highlights' && <p role="status" className="mt-2 text-sm text-[var(--text-secondary)]">{lang === 'zh' ? '正在读取本书划线和想法…' : 'Loading this book’s highlights and thoughts…'}</p>}
                {weReadBooks.length > 0 && (
                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                    {weReadBooks.map(candidate => (
                      <button key={candidate.externalId} type="button" onClick={() => void handleWeRead(candidate)} disabled={Boolean(weReadLoading) || importing} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-left text-sm hover:border-[var(--accent)] disabled:opacity-50">
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{candidate.title}</span>
                          <span className="block truncate text-xs text-[var(--text-secondary)]">{[candidate.author, lang === 'zh' ? `${candidate.highlightCount || 0} 条划线 / 想法` : `${candidate.highlightCount || 0} highlights / thoughts`].filter(Boolean).join(' · ')}</span>
                        </span>
                        <AppIcon name="chevronRight" size={16} />
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">{lang === 'zh' ? '微信读书 Key 用于读取笔记，AI 练习使用你自行配置的 TokenDance。' : 'The WeChat Reading key reads notes. AI practice uses your own TokenDance configuration.'}</p>
              </div>

              <div className="product-dialog-section">
                <label className="product-dialog-label">Readwise</label>
                <p className="mb-2 text-xs text-[var(--text-secondary)]">
                  {lang === 'zh'
                    ? '在 readwise.io/access_token 生成个人访问令牌，即可读取全部书籍、划线与笔记。'
                    : 'Create a personal token at readwise.io/access_token to read all books, highlights, and notes.'}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="password"
                    value={readwiseToken}
                    onChange={event => setReadwiseToken(event.target.value)}
                    autoComplete="off"
                    className="input-field w-full"
                    placeholder={lang === 'zh' ? 'Readwise 访问令牌' : 'Readwise access token'}
                    aria-label={lang === 'zh' ? 'Readwise 访问令牌' : 'Readwise access token'}
                  />
                  <input
                    type="text"
                    value={readwiseQuery}
                    onChange={event => setReadwiseQuery(event.target.value)}
                    className="input-field w-full"
                    placeholder={lang === 'zh' ? '按书名筛选（可选）' : 'Filter by title (optional)'}
                    aria-label={lang === 'zh' ? '按书名筛选' : 'Filter by title'}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleLoadReadwise}
                  disabled={readwiseLoading || !readwiseToken.trim()}
                  className="btn-secondary product-dialog-action mt-3 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <AppIcon name="refresh" tone="blue" size={16} />
                  {readwiseLoading
                    ? (lang === 'zh' ? '正在读取...' : 'Loading...')
                    : (lang === 'zh' ? '读取我的 Readwise 书籍' : 'Load my Readwise books')}
                </button>

                {readwiseBooks.length > 0 && (
                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                    {readwiseBooks.map(candidate => (
                      <button
                        key={candidate.externalId}
                        type="button"
                        onClick={() => handleSelectReadwiseBook(candidate)}
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-left text-sm hover:border-[var(--accent)]"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-[var(--text-primary)]">{candidate.title}</span>
                          <span className="block truncate text-xs text-[var(--text-secondary)]">
                            {[candidate.author, lang === 'zh'
                              ? `${candidate.highlightCount ?? candidate.highlights.length} 条划线`
                              : `${candidate.highlightCount ?? candidate.highlights.length} highlights`].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <AppIcon name="chevronRight" tone="muted" size={16} />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="product-dialog-section">
                <label className="product-dialog-label">Zotero</label>
                <p className="mb-2 text-xs text-[var(--text-secondary)]">
                  {lang === 'zh'
                    ? '在 zotero.org/settings/keys 创建个人 API Key（勾选读取权限），可导入 PDF 批注与笔记。'
                    : 'Create a personal API key with read access at zotero.org/settings/keys to import PDF annotations and notes.'}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="password"
                    value={zoteroKey}
                    onChange={event => setZoteroKey(event.target.value)}
                    autoComplete="off"
                    className="input-field w-full"
                    placeholder={lang === 'zh' ? 'Zotero API Key' : 'Zotero API key'}
                    aria-label={lang === 'zh' ? 'Zotero API Key' : 'Zotero API key'}
                  />
                  <input
                    type="text"
                    value={zoteroUserId}
                    onChange={event => setZoteroUserId(event.target.value)}
                    autoComplete="off"
                    className="input-field w-full"
                    placeholder={lang === 'zh' ? 'Zotero 用户 ID（数字）' : 'Zotero user ID (numeric)'}
                    aria-label={lang === 'zh' ? 'Zotero 用户 ID' : 'Zotero user ID'}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleLoadZotero}
                  disabled={zoteroLoading || !zoteroKey.trim() || !zoteroUserId.trim()}
                  className="btn-secondary product-dialog-action mt-3 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <AppIcon name="refresh" tone="violet" size={16} />
                  {zoteroLoading
                    ? (lang === 'zh' ? '正在读取...' : 'Loading...')
                    : (lang === 'zh' ? '读取我的 Zotero 批注' : 'Load my Zotero annotations')}
                </button>
                {zoteroBooks.length > 0 && (
                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                    {zoteroBooks.map(candidate => (
                      <button
                        key={candidate.externalId}
                        type="button"
                        onClick={() => selectCandidate(candidate, 'zotero', candidate.title || 'Zotero')}
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-left text-sm hover:border-[var(--accent)]"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-[var(--text-primary)]">
                            {candidate.title || (lang === 'zh' ? '未识别书名' : 'Unknown title')}
                          </span>
                          <span className="block truncate text-xs text-[var(--text-secondary)]">
                            {[candidate.author, lang === 'zh'
                              ? `${candidate.highlights.length} 条批注`
                              : `${candidate.highlights.length} annotations`].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <AppIcon name="chevronRight" tone="muted" size={16} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'text' && (
            <div className="space-y-4">
              <div className="product-dialog-section">
                <label className="product-dialog-label" htmlFor="highlight-import-source">
                  {lang === 'zh' ? '笔记来源' : 'Note source'}
                </label>
                <select
                  id="highlight-import-source"
                  value={textFormat}
                  onChange={event => setTextFormat(event.target.value as HighlightExportFormat)}
                  className="input-field w-full"
                >
                  {TEXT_FORMATS.map(item => (
                    <option key={item.value} value={item.value}>
                      {lang === 'zh' ? `${item.zh}（${item.hintZh}）` : `${item.en} (${item.hintEn})`}
                    </option>
                  ))}
                </select>
                {selectedTextSource && (
                  <div className="mt-2 rounded-lg bg-[var(--bg-secondary)] p-3 text-xs leading-5 text-[var(--text-secondary)]">
                    {selectedTextSource.guideZh || selectedTextSource.guideEn ? (
                      <p>
                        <span className="font-medium text-[var(--text-primary)]">
                          {lang === 'zh' ? '导出步骤：' : 'Export steps: '}
                        </span>
                        {textFormat === 'wechat'
                          ? (lang === 'zh' ? '在微信读书复制或导出自己的笔记，保留书名、章节与划线内容，然后粘贴到下方或选择笔记文件。' : 'Copy or export your own notes from WeChat Reading, keeping the book title, chapters, and highlights. Paste them below or choose the exported file.')
                          : (lang === 'zh' ? selectedTextSource.guideZh : selectedTextSource.guideEn)}
                      </p>
                    ) : null}
                    {selectedTextSource.officialUrl && (
                      <a
                        href={selectedTextSource.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                      >
                        <AppIcon name="externalLink" size={13} />
                        {lang === 'zh'
                          ? selectedTextSource.officialUrlLabelZh || '官方导出说明'
                          : selectedTextSource.officialUrlLabelEn || 'Official export guide'}
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="product-dialog-section">
                <label className="product-dialog-label" htmlFor="highlight-import-text">
                  {lang === 'zh' ? '粘贴笔记内容' : 'Paste notes'}
                </label>
                <textarea
                  id="highlight-import-text"
                  value={rawText}
                  onChange={event => setRawText(event.target.value)}
                  rows={7}
                  className="input-field min-h-[140px] w-full resize-y"
                  placeholder={lang === 'zh'
                    ? '把导出的笔记文本粘贴到这里，然后点击「解析内容」'
                    : 'Paste the exported notes here, then choose “Parse text”'}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleText(rawText, lang === 'zh' ? '粘贴的笔记文本' : 'Pasted notes')}
                    disabled={parsing || !rawText.trim()}
                    className="btn-secondary product-dialog-action disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <AppIcon name="scan" tone="blue" size={16} />
                    {lang === 'zh' ? '解析内容' : 'Parse text'}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={parsing}
                    className="btn-secondary product-dialog-action disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <AppIcon name="folder" tone="violet" size={16} />
                    {parsing ? (lang === 'zh' ? '读取中...' : 'Reading...') : (lang === 'zh' ? '选择笔记文件' : 'Choose notes file')}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.markdown,.csv,.html,.htm,text/plain,text/markdown,text/csv"
                    onChange={event => {
                      const file = event.target.files?.[0]
                      if (file) void handleTextFile(file)
                    }}
                    className="hidden"
                    aria-label={lang === 'zh' ? '选择笔记文件' : 'Choose notes file'}
                  />
                </div>
              </div>

              <div className="product-dialog-callout rounded-lg p-3 text-xs leading-5">
                {lang === 'zh'
                  ? '确认书名、章节和笔记预览后，再保存到自己的书架。AI 练习使用你自行配置的 TokenDance。'
                  : 'Check the book title, chapters, and note preview before saving to your library. AI practice uses your own TokenDance configuration.'}
              </div>
              {textBooks.length > 1 && (
                <div className="product-dialog-section">
                  <label className="product-dialog-label">
                    {lang === 'zh' ? '选择识别到的书籍' : 'Choose a detected book'}
                  </label>
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {textBooks.map(candidate => (
                      <button
                        key={candidate.externalId}
                        type="button"
                        onClick={() => selectCandidate(candidate, 'export', candidate.title)}
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-left text-sm hover:border-[var(--accent)]"
                      >
                        <span className="min-w-0 truncate font-medium text-[var(--text-primary)]">{candidate.title}</span>
                        <span className="shrink-0 text-xs text-[var(--text-secondary)]">
                          {lang === 'zh' ? `${candidate.highlights.length} 条` : `${candidate.highlights.length}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'platforms' && (
            <div className="space-y-4">
              <div className="product-dialog-callout rounded-lg p-3 text-xs leading-5">
                {lang === 'zh'
                  ? '使用各平台官方 API 或导出的笔记。微信读书 Key 仅在本次窗口使用，经本站转发到官方接口；Readwise 与 Zotero 令牌在当前浏览器中使用。'
                  : 'Use official platform APIs or exported notes. The WeChat Reading key is used for this dialog and forwarded through this server to its official API; Readwise and Zotero tokens are used in this browser.'}
              </div>

              {PLATFORM_CAPABILITY_GROUP_ORDER.map(kind => {
                const platforms = PLATFORM_CAPABILITIES.filter(platform => platform.kind === kind)
                if (platforms.length === 0) return null
                return (
                  <div key={kind} className="space-y-2">
                    <h3 className="text-xs font-semibold tracking-wide text-[var(--text-secondary)]">
                      {groupTitle(kind, lang)}
                    </h3>
                    {platforms.map(platform => {
                      const requirement = lang === 'zh' ? platform.requirementZh : platform.requirementEn
                      const guide = lang === 'zh' ? platform.guideZh : platform.guideEn
                      const linkLabel = lang === 'zh'
                        ? platform.officialUrlLabelZh || '官方导出说明'
                        : platform.officialUrlLabelEn || 'Official export guide'
                      return (
                        <div key={platform.id} className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3">
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-medium text-[var(--text-primary)]">{platform.name}</span>
                            <span className={`shrink-0 rounded px-2 py-0.5 text-xs ${kindClass(platform.kind)}`}>
                              {kindLabel(platform.kind, lang)}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm leading-6 text-[var(--text-secondary)]">
                            {lang === 'zh' ? platform.detailZh : platform.detailEn}
                          </p>
                          {requirement && (
                            <p className="mt-1 text-xs text-[var(--text-secondary)]">{requirement}</p>
                          )}
                          {guide && (
                            <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                              <span className="font-medium text-[var(--text-primary)]">
                                {kind === 'api'
                                  ? (lang === 'zh' ? '接入步骤：' : 'Setup steps: ')
                                  : (lang === 'zh' ? '导出步骤：' : 'Export steps: ')}
                              </span>
                              {guide}
                            </p>
                          )}
                          {platform.officialUrl && (
                            <a
                              href={platform.officialUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-2 inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                            >
                              <AppIcon name="externalLink" size={13} />
                              {linkLabel}
                            </a>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          )}

          {error && (
            <div role="alert" className="mt-4 rounded-lg border border-[var(--status-danger-border,rgba(220,38,38,0.35))] bg-[var(--status-danger-bg,rgba(220,38,38,0.1))] p-3 text-sm text-[var(--status-danger-fg,#b91c1c)]">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="product-dialog-status-warning mt-4 rounded-lg px-3 py-2 text-sm">
              {notice}
            </div>
          )}
          {pending.length > 0 && sourceKind && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <span className="min-w-0 truncate">
                {lang === 'zh'
                  ? `待导入来源：${sourceKind === 'weread' ? '微信读书' : sourceKind === 'readwise' ? 'Readwise' : sourceKind === 'zotero' ? 'Zotero' : '官方导出'} · ${sourceLabel}`
                  : `Pending source: ${sourceKind === 'weread' ? 'WeChat Reading' : sourceKind === 'readwise' ? 'Readwise' : sourceKind === 'zotero' ? 'Zotero' : 'Official export'} · ${sourceLabel}`}
              </span>
              <span className="shrink-0">
                {lang === 'zh' ? `${pending.length} 条划线 / 笔记` : `${pending.length} highlights/notes`}
              </span>
            </div>
          )}
          {pending.length > 0 && tab !== 'platforms' && (
            <details open className="mt-4 border-t border-[var(--border)] pt-3">
              <summary className="cursor-pointer text-sm font-medium">{lang === 'zh' ? `笔记预览 · 前 ${Math.min(3, pending.length)} 条，共 ${pending.length} 条` : `Preview · first ${Math.min(3, pending.length)} of ${pending.length} notes`}</summary>
              <div className="mt-3 space-y-3">
                {pending.slice(0, 3).map((highlight, index) => (
                  <div key={index} className={`${overlayStyles.practiceSource} text-sm leading-6`}>
                    {highlight.chapterTitle && <p className="text-xs text-[var(--text-secondary)]">{highlight.chapterTitle}</p>}
                    {highlight.quote && <blockquote className="max-h-28 overflow-y-auto whitespace-pre-wrap border-l-2 border-[var(--accent)] pl-3">{highlight.quote}</blockquote>}
                    {highlight.note && <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap text-[var(--text-secondary)]">{highlight.note}</p>}
                  </div>
                ))}
              </div>
            </details>
          )}
          {tab !== 'platforms' && pending.length > 0 && (
            <div className="product-dialog-section mt-4 space-y-3">
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <label htmlFor="highlight-import-target" className="shrink-0 text-xs font-medium text-[var(--text-secondary)]">
                  {lang === 'zh' ? '关联书籍' : 'Linked book'}
                </label>
                <select
                  id="highlight-import-target"
                  value={targetId || '__new__'}
                  onChange={event => setTargetId(event.target.value === '__new__' ? '' : event.target.value)}
                  className="input-field w-full min-w-0 flex-1 truncate !py-2 text-sm"
                >
                  <option value="__new__">
                    {lang === 'zh'
                      ? `新建书籍${bookTitle.trim() ? zhBookTitle(bookTitle) : ''}`
                      : `Create ${bookTitle.trim() ? `“${bookTitle.trim()}”` : 'a book'}`}
                  </option>
                  {books.map(book => (
                    <option key={book.id} value={book.id}>{book.name}</option>
                  ))}
                </select>
              </div>
              {!targetId && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={bookTitle}
                    onChange={event => setBookTitle(event.target.value)}
                    className="input-field min-w-0 !py-2 text-sm"
                    placeholder={lang === 'zh' ? '书名（必填）' : 'Book title (required)'}
                    aria-label={lang === 'zh' ? '新书书名' : 'New book title'}
                  />
                  <input
                    type="text"
                    value={bookAuthor}
                    onChange={event => setBookAuthor(event.target.value)}
                    className="input-field min-w-0 !py-2 text-sm"
                    placeholder={lang === 'zh' ? '作者（可选）' : 'Author (optional)'}
                    aria-label={lang === 'zh' ? '新书作者' : 'New book author'}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <div className="product-dialog-footer justify-end">
          <button type="button" onClick={handleClose} disabled={importing} className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50">
            {lang === 'zh' ? '关闭' : 'Close'}
          </button>
          {tab !== 'platforms' && (
            <button
              type="button"
              onClick={handleImport}
              disabled={importing || parsing || Boolean(weReadLoading) || pending.length === 0 || (!targetBook && !bookTitle.trim())}
              className="btn-primary items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <AppIcon name="check" size={17} />
              {importing
                ? (lang === 'zh' ? '正在导入...' : 'Importing...')
                : (lang === 'zh' ? `导入 ${pending.length} 条` : `Import ${pending.length}`)}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
