'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Book, HighlightColor, NoteRecord } from '@/lib/store'
import type { Language } from '@/lib/i18n'
import { MAX_BOOKMARKS_PER_BOOK, MAX_NOTE_TAG_LENGTH, MAX_NOTE_TAGS } from '@/lib/dataLimits'
import { logger } from '@/lib/logger'
import { getFocusableElements } from '@/lib/accessibility'
import { updateReadingProgress } from '@/lib/readingProgress'
import { clampReaderFontSize, MIN_READER_FONT_SIZE, readReaderFontSize, storeReaderFontSize } from '@/lib/readingAppearance'
import { openAssistantWithSelection, requestAssistantOpen } from '@/lib/assistantEvents'
import { createSelectionSource } from '@/lib/selectionSources'
import type { QuickPracticeSelection } from './QuickPractice'
import {
  buildReaderSections,
  buildReaderToc,
  extractSectionBody,
  findSectionIndexForOffset,
  flattenReaderToc,
  getReaderProgressPercentage,
  getSectionBodyStart,
  MAX_HIGHLIGHT_QUOTE_CHARS
} from '@/lib/readerSections'
import {
  applyDomAnnotations,
  buildBookmarkSnippet,
  DEFAULT_HIGHLIGHT_COLOR,
  findTermRanges,
  isHighlightColor,
  MAX_SEARCH_MATCHES,
  MAX_SEARCH_TERM_LENGTH,
  normalizeNoteTags,
  scanDocumentMatches,
  type SearchMatch
} from '@/lib/readerAnnotations'
import { SUPPORTED_FILE_TYPES } from '@/lib/document-parser'
import { scanMarkdownHeadings } from '@/lib/markdownSyntax'
import AppIcon from './AppIcon'
import HighlightColorPicker, { HIGHLIGHT_DOT_CLASSES } from './HighlightColorPicker'
import MarkdownRenderer from './MarkdownRenderer'
import styles from './ReadingWorkspace.module.css'

export interface ReaderHighlightDraft {
  quote: string
  note: string
  chapterIndex?: number
  chapterTitle?: string
  /** 划线在全书正文中的起始偏移，用于精确回到原文位置。 */
  offset?: number
  color?: HighlightColor
  tags?: string[]
}

export interface ReaderHighlightPatch {
  note?: string
  color?: HighlightColor
  /** 传入时整体替换标签，缺省表示不改标签。 */
  tags?: string[]
}

export interface ReaderBookmarkDraft {
  chapterIndex: number
  /** 书签在全书正文中的字符偏移。 */
  offset: number
  chapterTitle?: string
  snippet: string
  label?: string
  color?: HighlightColor
}

export interface ReaderBookmarkPatch {
  label?: string
  color?: HighlightColor
}

interface Props {
  book: Book
  lang: Language
  /** 保存划线或划线笔记，返回是否保存成功。 */
  onSaveHighlight: (draft: ReaderHighlightDraft) => Promise<boolean>
  /** 修改划线备注与颜色。 */
  onUpdateHighlight: (id: string, patch: ReaderHighlightPatch) => Promise<boolean>
  /** 删除划线。 */
  onDeleteHighlight: (id: string) => Promise<boolean>
  /** 添加书签。 */
  onSaveBookmark: (draft: ReaderBookmarkDraft) => Promise<boolean>
  /** 修改书签备注与颜色。 */
  onUpdateBookmark: (id: string, patch: ReaderBookmarkPatch) => Promise<boolean>
  /** 删除书签。 */
  onDeleteBookmark: (id: string) => Promise<boolean>
  /** 从笔记或书签列表跳回原文时传入的章节下标。 */
  focusChapterIndex?: number | null
  /** 从笔记或书签列表跳回原文时传入的字符偏移，优先于章节定位。 */
  focusOffset?: number | null
  /** 阅读进度写入后的回调，用于同步书架与后续 AI 上下文。 */
  onProgressSaved?: () => void
  onPracticeSelection?: (selection: QuickPracticeSelection) => void
  /** 为无原文书籍直接导入电子书文件的回调。 */
  onImportDocument?: (file: File) => Promise<boolean>
}

type ReaderTheme = 'light' | 'paper' | 'dark'
type PanelTab = 'toc' | 'highlights' | 'bookmarks' | 'search'
/** 划线面板的章节筛选：全部章节、未标注章节，或 book.chapters 的下标。 */
type ChapterFilter = 'all' | 'none' | number

interface PopoverAnchor {
  top: number
  bottom: number
  center: number
}

interface SelectionState {
  text: string
  /** Exact character offset in book.documentContent for this DOM selection. */
  offset?: number
  anchor: PopoverAnchor
}

interface Notice {
  tone: 'success' | 'error'
  text: string
}

/** 正文里点开的划线编辑器。 */
interface MarkEditorState {
  id: string
  anchor: PopoverAnchor
  note: string
  color: HighlightColor
  tags: string[]
}

/** 侧栏里展开的划线编辑表单。 */
interface HighlightEditState {
  id: string
  note: string
  color: HighlightColor
  tags: string[]
}

/** 侧栏里展开的书签编辑表单。 */
interface BookmarkEditState {
  id: string
  label: string
  color: HighlightColor
}

const THEME_KEY = 'feynman-reader-theme'
const HIGHLIGHT_COLOR_KEY = 'feynman-reader-highlight-color'
const TOC_RENDER_LIMIT = 600
const MAX_HIGHLIGHT_NOTE_CHARS = 2000
const MAX_BOOKMARK_LABEL_CHARS = 200
const NOTICE_DURATION = 2600

function closestTextOffset(source: string, selected: string, approximateOffset: number): number {
  let best = source.indexOf(selected)
  if (best < 0) return -1
  let cursor = best + Math.max(1, selected.length)
  while (cursor < source.length) {
    const next = source.indexOf(selected, cursor)
    if (next < 0) break
    if (Math.abs(next - approximateOffset) < Math.abs(best - approximateOffset)) best = next
    cursor = next + Math.max(1, selected.length)
  }
  return best
}

function popoverAnchor(rect: DOMRect): PopoverAnchor {
  return { top: rect.top, bottom: rect.bottom, center: rect.left + rect.width / 2 }
}

function placeReaderPopover(element: HTMLElement, anchor: PopoverAnchor, toolbarBottom: number) {
  const viewport = window.visualViewport
  const viewportTop = viewport?.offsetTop ?? 0
  const viewportLeft = viewport?.offsetLeft ?? 0
  const viewportHeight = viewport?.height ?? window.innerHeight
  const viewportWidth = viewport?.width ?? window.innerWidth
  const inset = 8
  const minTop = Math.max(viewportTop + inset, Math.min(toolbarBottom + inset, 144))
  element.style.maxHeight = `${Math.min(viewportHeight * .65, viewportHeight + viewportTop - minTop - inset)}px`
  const maxTop = Math.max(minTop, viewportTop + viewportHeight - element.offsetHeight - inset)
  const above = anchor.top - element.offsetHeight - inset
  const below = anchor.bottom + inset
  const maxLeft = Math.max(viewportLeft + inset, viewportLeft + viewportWidth - element.offsetWidth - inset)
  element.style.top = `${Math.max(minTop, Math.min(maxTop, above >= minTop ? above : below))}px`
  element.style.left = `${Math.max(viewportLeft + inset, Math.min(maxLeft, anchor.center - element.offsetWidth / 2))}px`
}

function readStoredTheme(): ReaderTheme {
  if (typeof window === 'undefined') return 'light'
  const raw = window.localStorage.getItem(THEME_KEY)
  return raw === 'paper' || raw === 'dark' || raw === 'light' ? raw : 'light'
}

function readStoredColor(): HighlightColor {
  if (typeof window === 'undefined') return DEFAULT_HIGHLIGHT_COLOR
  const raw = window.localStorage.getItem(HIGHLIGHT_COLOR_KEY)
  return isHighlightColor(raw) ? raw : DEFAULT_HIGHLIGHT_COLOR
}

function normalizeColor(value: unknown): HighlightColor {
  return isHighlightColor(value) ? value : DEFAULT_HIGHLIGHT_COLOR
}

/** 划线记录里 content 保存的是用户备注；没有备注时与原文相同。 */
function noteTextOf(record: NoteRecord): string {
  const content = (record.content || '').trim()
  return content && content !== (record.quote || '').trim() ? content : ''
}

/**
 * 划线标签编辑器：回车或逗号提交，点标签上的叉移除。
 * 单个标签长度与数量上限统一走 `normalizeNoteTags`，与备份导入保持同一口径。
 */
function TagEditor({
  tags,
  onChange,
  zh,
  disabled = false,
  suggestions = []
}: {
  tags: string[]
  onChange: (tags: string[]) => void
  zh: boolean
  disabled?: boolean
  suggestions?: string[]
}) {
  const [draft, setDraft] = useState('')
  const suggestionId = useId()
  const full = tags.length >= MAX_NOTE_TAGS

  const commit = () => {
    const next = normalizeNoteTags([...tags, draft])
    setDraft('')
    if (next.length !== tags.length) onChange(next)
  }

  return (
    <div className="min-w-0">
      {tags.length > 0 && (
        <ul className="mb-1 flex flex-wrap items-center gap-1.5">
          {tags.map(tag => (
            <li key={tag} className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-secondary)] px-2 py-0.5 text-xs">
              {tag}
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(tags.filter(item => item !== tag))}
                aria-label={zh ? `移除标签 ${tag}` : `Remove tag ${tag}`}
                className="text-[var(--text-secondary)] hover:text-red-500 disabled:opacity-40"
              >
                <AppIcon name="close" size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ',') return
          event.preventDefault()
          commit()
        }}
        onBlur={() => draft.trim() && commit()}
        maxLength={MAX_NOTE_TAG_LENGTH}
        disabled={disabled || full}
        list={suggestionId}
        aria-label={zh ? '添加标签' : 'Add tag'}
        placeholder={full
          ? (zh ? `最多 ${MAX_NOTE_TAGS} 个标签` : `Up to ${MAX_NOTE_TAGS} tags`)
          : (zh ? '输入标签后回车，例如「论证结构」' : 'Type a tag and press Enter')}
        className="input-field !py-1.5 text-xs disabled:opacity-50"
      />
      <datalist id={suggestionId}>
        {suggestions
          .filter(tag => !tags.includes(tag))
          .slice(0, 50)
          .map(tag => <option key={tag} value={tag} />)}
      </datalist>
    </div>
  )
}

export default function BookReader({
  book,
  lang,
  onSaveHighlight,
  onUpdateHighlight,
  onDeleteHighlight,
  onSaveBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  focusChapterIndex,
  focusOffset,
  onProgressSaved,
  onPracticeSelection,
  onImportDocument
}: Props) {
  const zh = lang === 'zh'
  const content = book.documentContent ?? ''
  const sections = useMemo(
    () => buildReaderSections({ documentContent: content, chapters: book.chapters }),
    [content, book.chapters]
  )
  const tocItems = useMemo(
    () => buildReaderToc({ documentContent: content, chapters: book.chapters }, sections),
    [content, book.chapters, sections]
  )
  const flatTocItems = useMemo(() => flattenReaderToc(tocItems), [tocItems])

  const [sectionIndex, setSectionIndex] = useState(0)
  const [fontSize, setFontSize] = useState(MIN_READER_FONT_SIZE)
  const [theme, setTheme] = useState<ReaderTheme>('light')
  const [showPanel, setShowPanel] = useState(false)
  const [compactPanel, setCompactPanel] = useState(false)
  const [panelTab, setPanelTab] = useState<PanelTab>('toc')
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const [selectionColor, setSelectionColor] = useState<HighlightColor>(DEFAULT_HIGHLIGHT_COLOR)
  const [noteComposerOpen, setNoteComposerOpen] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [panelBusy, setPanelBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [markEditor, setMarkEditor] = useState<MarkEditorState | null>(null)
  const [highlightEdit, setHighlightEdit] = useState<HighlightEditState | null>(null)
  const [bookmarkEdit, setBookmarkEdit] = useState<BookmarkEditState | null>(null)
  const [chapterFilter, setChapterFilter] = useState<ChapterFilter>('all')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [selectionTags, setSelectionTags] = useState<string[]>([])
  const [searchInput, setSearchInput] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([])
  const [activeMatchOffset, setActiveMatchOffset] = useState<number | null>(null)
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{ type: 'search'; offset: number } | { type: 'highlight'; id: string } | null>(null)
  const [importingDocument, setImportingDocument] = useState(false)
  /** 当前已越过正文顶部阈值的最后一个标题偏移，用于目录当前项高亮。 */
  const [activeHeadingOffset, setActiveHeadingOffset] = useState<number | null>(null)
  /** 目录点击后待滚动到的全书标题偏移；跨分节时先切节，渲染出标题锚点后再滚动。 */
  const [pendingHeadingOffset, setPendingHeadingOffset] = useState<number | null>(null)

  const articleRef = useRef<HTMLElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const selectionPanelRef = useRef<HTMLDivElement>(null)
  const markPanelRef = useRef<HTMLDivElement>(null)
  const panelCloseRef = useRef<HTMLButtonElement>(null)
  const panelTriggerRef = useRef<HTMLElement | null>(null)
  const panelId = useId()
  const readerBodyRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const importFileInputRef = useRef<HTMLInputElement>(null)
  const noticeTimerRef = useRef<number | null>(null)
  const progressCallbackRef = useRef(onProgressSaved)
  const restoredProgressRef = useRef<string | null>(null)

  useEffect(() => {
    progressCallbackRef.current = onProgressSaved
  }, [onProgressSaved])

  useEffect(() => {
    setFontSize(readReaderFontSize())
    setTheme(readStoredTheme())
    setSelectionColor(readStoredColor())
  }, [])

  useEffect(() => {
    storeReaderFontSize(fontSize)
  }, [fontSize])

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(THEME_KEY, theme)
  }, [theme])

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(HIGHLIGHT_COLOR_KEY, selectionColor)
  }, [selectionColor])

  useEffect(() => () => {
    if (noticeTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(noticeTimerRef.current)
    }
  }, [])

  // 打开书籍时恢复到上次读到的位置；换书后重新定位。
  useEffect(() => {
    if (sections.length === 0) return
    const persistedPage = book.readingProgress?.currentPage ?? 1
    const restoredKey = `${book.id}:${persistedPage}:${sections.length}`
    if (restoredProgressRef.current === restoredKey) return
    restoredProgressRef.current = restoredKey
    setSectionIndex(Math.min(Math.max(0, persistedPage - 1), sections.length - 1))
    // 只在书籍或进度基数变化时恢复位置，用户翻页后不再回跳。
  }, [book.id, sections.length, book.readingProgress?.currentPage])

  useEffect(() => {
    if (sections.length === 0) return
    if (typeof focusOffset === 'number' && Number.isFinite(focusOffset) && focusOffset >= 0) {
      setSectionIndex(findSectionIndexForOffset(sections, focusOffset))
      return
    }
    if (focusChapterIndex === undefined || focusChapterIndex === null || focusChapterIndex < 0) return
    const target = sections.findIndex(section => section.chapterIndex === focusChapterIndex)
    if (target >= 0) setSectionIndex(target)
  }, [focusChapterIndex, focusOffset, sections])

  // 换书后清掉上一本书留下的筛选与草稿，避免筛选到空列表。
  useEffect(() => {
    setChapterFilter('all')
    setTagFilter(null)
    setSelectionTags([])
  }, [book.id])

  const persistedPage = book.readingProgress?.currentPage ?? 0
  const persistedTotal = book.readingProgress?.totalPages ?? 0

  // 阅读进度延迟写入，避免快速翻页时频繁触发云端快照。
  useEffect(() => {
    if (sections.length === 0) return
    const nextPage = sectionIndex + 1
    if (persistedPage === nextPage && persistedTotal === sections.length) return
    const timer = setTimeout(() => {
      try {
        updateReadingProgress(book.id, nextPage, sections.length)
        progressCallbackRef.current?.()
      } catch (error) {
        logger.warn('阅读进度保存失败：', error)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [book.id, sectionIndex, sections.length, persistedPage, persistedTotal])

  const section = sections[sectionIndex]
  const body = section ? extractSectionBody(content, section) : ''
  const bodyStart = useMemo(
    () => (section ? getSectionBodyStart(content, section) : 0),
    [content, section]
  )
  const headingOffsets = useMemo(
    () => scanMarkdownHeadings(body).map(heading => heading.start + bodyStart),
    [body, bodyStart]
  )
  /**
   * 正文渲染时传给标题锚点的全书基准偏移。
   * 章节标题行已从正文剥离时分节起点不计入 Markdown 行，需要以正文起点重新计数。
   */
  const headingOffsetBase = bodyStart
  const highlights = useMemo(
    () => (book.noteRecords || []).filter(record => Boolean(record.quote && record.quote.trim())),
    [book.noteRecords]
  )
  const bookmarks = useMemo(() => book.bookmarks || [], [book.bookmarks])
  /** 全书已有标签，作为标签输入的建议项，避免同一主题写成多个写法。 */
  const highlightTags = useMemo(() => {
    const tags: string[] = []
    const seen = new Set<string>()
    highlights.forEach(record => {
      normalizeNoteTags(record.tags).forEach(tag => {
        const key = tag.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        tags.push(tag)
      })
    })
    return tags.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  }, [highlights])

  const chapterOptions = useMemo(() => {
    const options: Array<{ index: number; title: string }> = []
    const seen = new Set<number>()
    highlights.forEach(record => {
      const index = record.chapterIndex
      if (typeof index !== 'number' || index < 0 || seen.has(index)) return
      seen.add(index)
      const title = (record.chapterTitle || '').trim()
      options.push({
        index,
        title: title || (zh ? `第 ${index + 1} 章` : `Chapter ${index + 1}`)
      })
    })
    return options.sort((a, b) => a.index - b.index)
  }, [highlights, zh])

  const hasUnassignedHighlights = useMemo(
    () => highlights.some(record => typeof record.chapterIndex !== 'number' || record.chapterIndex < 0),
    [highlights]
  )

  const visibleHighlights = useMemo(() => highlights.filter(record => {
    if (chapterFilter === 'none') {
      if (typeof record.chapterIndex === 'number' && record.chapterIndex >= 0) return false
    } else if (chapterFilter !== 'all' && record.chapterIndex !== chapterFilter) {
      return false
    }
    if (tagFilter) {
      const tags = normalizeNoteTags(record.tags)
      if (!tags.some(tag => tag.toLowerCase() === tagFilter.toLowerCase())) return false
    }
    return true
  }), [chapterFilter, highlights, tagFilter])

  // 标签被改名或删除后，正在生效的筛选需要跟着失效，否则面板会停在空列表。
  useEffect(() => {
    if (!tagFilter) return
    if (!highlightTags.some(tag => tag.toLowerCase() === tagFilter.toLowerCase())) setTagFilter(null)
  }, [highlightTags, tagFilter])

  const progressPercentage = getReaderProgressPercentage(sectionIndex, sections.length)
  /**
   * 目录高亮按真实标题锚点计算，避免字号、图片、表格等改变高度后字符比例失真。
   * 当前分节尚未越过第一个标题时，仍高亮该章节在目录中的入口。
   */
  const activeTocIndex = useMemo(() => {
    const fallbackOffset = sections[sectionIndex]?.start ?? 0
    const targetOffset = activeHeadingOffset ?? fallbackOffset
    let active = -1
    for (let index = 0; index < flatTocItems.length; index += 1) {
      const item = flatTocItems[index]
      if (item.sectionIndex > sectionIndex) break
      if (item.sectionIndex < sectionIndex || item.offset <= targetOffset) active = index
    }
    return active >= 0 ? active : 0
  }, [activeHeadingOffset, flatTocItems, sectionIndex, sections])

  const searchRanges = useMemo(
    () => (searchKeyword ? findTermRanges(body, searchKeyword) : []),
    [body, searchKeyword]
  )
  const searchOffsets = useMemo(
    () => searchRanges.map(range => bodyStart + range.start),
    [bodyStart, searchRanges]
  )

  // Post-render DOM annotation: wraps matched text nodes with <mark> after Markdown
  // & KaTeX have rendered, then restores original Text nodes cleanly before reconciliation.
  useLayoutEffect(() => {
    const container = readerBodyRef.current
    if (!container) return
    return applyDomAnnotations(container, {
      highlights,
      bodyStart,
      searchKeyword,
      searchOffsets,
      activeSearchOffset: activeMatchOffset
    })
  }, [activeMatchOffset, body, bodyStart, highlights, searchKeyword, searchOffsets, sectionIndex])

  // 同一帧同步分节进度、工具栏材质和目录高亮，持久化仍以分节为单位。
  useEffect(() => {
    const article = articleRef.current
    const toolbar = toolbarRef.current
    const container = readerBodyRef.current
    if (!article || !toolbar || !container) return
    let frame = 0
    const headings = container.querySelectorAll<HTMLElement>('[data-reader-heading][data-reader-offset]')
    const readScrollState = () => {
      const rect = article.getBoundingClientRect()
      const toolbarBottom = toolbar.getBoundingClientRect().bottom
      const progress = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / Math.max(1, rect.height)))
      const threshold = Math.max(toolbarBottom, Math.min(180, Math.max(96, window.innerHeight * 0.25)))
      let nextOffset: number | null = null
      headings.forEach(heading => {
        if (heading.getBoundingClientRect().top > threshold) return
        const offset = Number(heading.dataset.readerOffset)
        if (Number.isFinite(offset)) nextOffset = offset
      })
      toolbar.dataset.scrolled = String(rect.top < toolbarBottom)
      toolbar.style.setProperty('--section-progress', String(progress))
      setActiveHeadingOffset(nextOffset)
    }
    const requestUpdate = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        readScrollState()
      })
    }
    requestUpdate()
    window.addEventListener('scroll', requestUpdate, { passive: true })
    window.addEventListener('resize', requestUpdate)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(requestUpdate)
    observer?.observe(article)
    observer?.observe(toolbar)
    return () => {
      window.removeEventListener('scroll', requestUpdate)
      window.removeEventListener('resize', requestUpdate)
      observer?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [body, fontSize, headingOffsets, sectionIndex])

  const currentSectionBookmark = useMemo(
    () => (section ? bookmarks.find(item => item.offset >= section.start && item.offset < section.end) ?? null : null),
    [bookmarks, section]
  )

  const showNotice = useCallback((tone: Notice['tone'], text: string) => {
    setNotice({ tone, text })
    if (noticeTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = null
    }
    if (tone === 'success' && typeof window !== 'undefined') {
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null
        setNotice(null)
      }, NOTICE_DURATION)
    }
  }, [])

  const goToSection = useCallback((index: number, resetScroll = true) => {
    if (sections.length === 0) return
    setSectionIndex(Math.min(Math.max(0, index), sections.length - 1))
    setSelection(null)
    setNoteComposerOpen(false)
    setMarkEditor(null)
    if (resetScroll && typeof window !== 'undefined') {
      window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }))
    }
  }, [sections.length])

  const goToOffset = useCallback((offset: number, resetScroll = true) => {
    goToSection(findSectionIndexForOffset(sections, offset), resetScroll)
  }, [goToSection, sections])

  /** 目录跳转：章节切到对应分节，标题再滚动到带同偏移锚点的标题节点。 */
  const goToTocItem = useCallback((targetSectionIndex: number, targetOffset: number) => {
    const target = sections[Math.min(Math.max(0, targetSectionIndex), Math.max(0, sections.length - 1))]
    setPendingHeadingOffset(targetOffset)
    setActiveHeadingOffset(targetOffset)
    if (target?.index !== sectionIndex) goToSection(targetSectionIndex, false)
  }, [goToSection, sectionIndex, sections])

  useLayoutEffect(() => {
    const currentSection = sections[sectionIndex]
    if (pendingHeadingOffset === null || typeof window === 'undefined' || !currentSection) return
    const frame = window.requestAnimationFrame(() => {
      const anchor = readerBodyRef.current?.querySelector<HTMLElement>(
        `[data-reader-heading][data-reader-offset="${pendingHeadingOffset}"]`
      )
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      if (anchor) anchor.scrollIntoView({ block: 'start', behavior })
      else window.scrollTo({ top: 0, behavior })
      setPendingHeadingOffset(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [pendingHeadingOffset, sectionIndex, sections])

  useEffect(() => {
    if (!pendingScrollTarget || typeof window === 'undefined') return
    const frame = window.requestAnimationFrame(() => {
      const container = readerBodyRef.current
      if (!container) return
      const target = pendingScrollTarget.type === 'search'
        ? (container.querySelector<HTMLElement>('[data-reader-search-active="true"]')
          || container.querySelector<HTMLElement>(`[data-reader-search="${pendingScrollTarget.offset}"]`))
        : container.querySelector<HTMLElement>(`[data-highlight-id="${encodeURIComponent(pendingScrollTarget.id)}"]`)
      if (target && typeof target.scrollIntoView === 'function') {
        const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
        target.scrollIntoView({ behavior, block: 'center' })
      }
      setPendingScrollTarget(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [pendingScrollTarget, sectionIndex, activeMatchOffset, highlights])

  const goPrevious = useCallback(() => goToSection(sectionIndex - 1), [goToSection, sectionIndex])
  const goNext = useCallback(() => goToSection(sectionIndex + 1), [goToSection, sectionIndex])

  const closePanel = useCallback((restoreFocus = true) => {
    setShowPanel(false)
    setHighlightEdit(null)
    setBookmarkEdit(null)
    if (restoreFocus) panelTriggerRef.current?.focus({ preventScroll: true })
    panelTriggerRef.current = null
  }, [])

  const openPanel = useCallback((tab: PanelTab, trigger?: HTMLElement) => {
    if (trigger) panelTriggerRef.current = trigger
    setSelection(null)
    setNoteComposerOpen(false)
    setMarkEditor(null)
    setPanelTab(tab)
    setShowPanel(true)
  }, [])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const check = () => setCompactPanel(query.matches)
    check()
    query.addEventListener('change', check)
    return () => query.removeEventListener('change', check)
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.closest('[role="dialog"]') && !panelRef.current?.contains(target)) return
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        openPanel('search')
        window.requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }))
        return
      }
      if (event.key === 'Escape' && (showPanel || selection || markEditor)) {
        event.preventDefault()
        setSelection(null)
        setNoteComposerOpen(false)
        setMarkEditor(null)
        if (showPanel) closePanel()
        return
      }
      if (event.key === 'Tab' && showPanel && compactPanel) {
        const focusable = panelRef.current ? getFocusableElements(panelRef.current) : []
        const first = focusable[0]
        const last = focusable.at(-1)
        if (first && last && ((!event.shiftKey && target === last) || (event.shiftKey && target === first))) {
          event.preventDefault()
          const nextTarget = event.shiftKey ? last : first
          nextTarget.focus()
        }
        return
      }
      if (showPanel || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || target?.closest('a, textarea, input, select, [contenteditable="true"]')) return
      if (event.key === 'ArrowLeft') goPrevious()
      if (event.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [closePanel, compactPanel, goNext, goPrevious, markEditor, openPanel, selection, showPanel])

  useEffect(() => {
    if (!showPanel) return
    const handlePointerDown = (event: PointerEvent) => {
      if (window.matchMedia?.('(min-width: 1280px)').matches) return
      const target = event.target as Node
      if (panelRef.current?.contains(target) || toolbarRef.current?.contains(target)) return
      closePanel(compactPanel)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [closePanel, compactPanel, showPanel])

  // 快捷选区随原文滚动消失；正在编辑的划线或笔记保留在浮层中，避免丢失草稿。
  useEffect(() => {
    const handleScroll = () => {
      if (!noteComposerOpen) setSelection(null)
    }
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [noteComposerOpen])

  useEffect(() => {
    if (showPanel) panelCloseRef.current?.focus({ preventScroll: true })
  }, [showPanel])

  useEffect(() => {
    if (showPanel && panelTab === 'search') searchInputRef.current?.focus({ preventScroll: true })
  }, [showPanel, panelTab])

  useLayoutEffect(() => {
    const element = selection ? selectionPanelRef.current : markPanelRef.current
    const anchor = selection?.anchor ?? markEditor?.anchor
    if (!element || !anchor) return
    const place = () => placeReaderPopover(element, anchor, toolbarRef.current?.getBoundingClientRect().bottom ?? 0)
    place()
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [markEditor, noteComposerOpen, selection])

  const captureSelection = useCallback(() => {
    if (typeof window === 'undefined') return
    const currentSelection = window.getSelection()
    if (!currentSelection || currentSelection.isCollapsed || currentSelection.rangeCount === 0) {
      setSelection(null)
      return
    }
    const range = currentSelection.getRangeAt(0)
    if (!articleRef.current?.contains(range.commonAncestorContainer)) {
      setSelection(null)
      return
    }
    const readerBody = readerBodyRef.current
    const selectionStartsInBody = readerBody?.contains(range.startContainer) ?? false
    const selectionEndsInBody = readerBody?.contains(range.endContainer) ?? false
    const rawSelection = currentSelection.toString()
    const text = rawSelection.replace(/[ \t]+\n/g, '\n').trim()
    if (text.length < 2) {
      setSelection(null)
      return
    }
    const rect = range.getBoundingClientRect()
    let offset: number | undefined
    if (readerBody && selectionStartsInBody && selectionEndsInBody) {
      const prefix = range.cloneRange()
      prefix.selectNodeContents(readerBody)
      prefix.setEnd(range.startContainer, range.startOffset)
      const leadingWhitespace = rawSelection.length - rawSelection.trimStart().length
      const approximate = prefix.toString().length + leadingWhitespace
      const matched = closestTextOffset(body, text, approximate)
      if (matched >= 0) offset = bodyStart + matched
    }
    setMarkEditor(null)
    setSelection({
      text: text.slice(0, MAX_HIGHLIGHT_QUOTE_CHARS),
      ...(offset !== undefined ? { offset } : {}),
      anchor: popoverAnchor(rect)
    })
  }, [body, bodyStart])

  const clearSelection = () => {
    setSelection(null)
    setNoteComposerOpen(false)
    setNoteDraft('')
    setSelectionTags([])
    if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges()
  }

  const saveHighlight = async (withNote: boolean) => {
    if (!selection || saving) return
    setSaving(true)
    try {
      const index = body.indexOf(selection.text)
      const saved = await onSaveHighlight({
        quote: selection.text,
        note: withNote ? noteDraft.trim() : '',
        chapterIndex: section && section.chapterIndex >= 0 ? section.chapterIndex : undefined,
        chapterTitle: section?.title || undefined,
        offset: selection.offset ?? (index >= 0 ? bodyStart + index : undefined),
        color: selectionColor,
        tags: normalizeNoteTags(selectionTags)
      })
      if (!saved) {
        showNotice('error', zh ? '划线未能保存，请稍后重试。' : 'The highlight could not be saved. Please try again.')
        return
      }
      clearSelection()
      showNotice('success', zh
        ? '已保存到「我的笔记」，可用于费曼复述与 AI 多视角分析。'
        : 'Saved to Notes. It will ground your Feynman practice and AI analysis.')
    } finally {
      setSaving(false)
    }
  }

  const askAssistantAboutSelection = () => {
    if (!selection) return
    const index = body.indexOf(selection.text)
    const offset = selection.offset ?? (index >= 0 ? bodyStart + index : bodyStart)
    openAssistantWithSelection({
      text: selection.text,
      source: createSelectionSource(
        { kind: 'original', bookId: book.id, offset },
        section?.title ? `《${book.name}》· ${section.title}` : `《${book.name}》原文`,
        selection.text
      ),
      bookId: book.id,
      lang
    })
    clearSelection()
  }

  // 触屏设备拖动手柄调整选区时不会再次触发 touchend，通过防抖 selectionchange 同步浮层位置。
  useEffect(() => {
    if (typeof window === 'undefined' || noteComposerOpen || markEditor) return
    const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window
    if (!isCoarsePointer) return
    let timer: number | null = null
    const handleSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        captureSelection()
      }, 180)
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [captureSelection, markEditor, noteComposerOpen])

  const copySelectedText = async () => {
    if (!selection) return
    try {
      await navigator.clipboard.writeText(selection.text)
      showNotice('success', zh ? '已复制到剪贴板。' : 'Copied to clipboard.')
    } catch {
      showNotice('error', zh ? '复制失败，请重试。' : 'Copy failed. Please try again.')
    }
  }

  const runPanelAction = async (action: () => Promise<boolean>, failureText: string): Promise<boolean> => {
    if (panelBusy) return false
    setPanelBusy(true)
    try {
      const ok = await action()
      if (!ok) showNotice('error', failureText)
      return ok
    } finally {
      setPanelBusy(false)
    }
  }

  const openMarkEditor = (record: NoteRecord, element: HTMLElement) => {
    if (typeof window === 'undefined') return
    // 用户正在选择文本时不要弹浮层，避免打断划线。
    if (window.getSelection()?.toString().trim()) return
    const rect = element.getBoundingClientRect()
    setSelection(null)
    setNoteComposerOpen(false)
    setMarkEditor({
      id: record.id,
      anchor: popoverAnchor(rect),
      note: noteTextOf(record),
      color: normalizeColor(record.color),
      tags: normalizeNoteTags(record.tags)
    })
  }

  const saveMarkEditor = async () => {
    if (!markEditor) return
    const { id, note, color, tags } = markEditor
    const ok = await runPanelAction(
      () => onUpdateHighlight(id, { note: note.trim(), color, tags: normalizeNoteTags(tags) }),
      zh ? '划线更新失败，请稍后重试。' : 'The highlight could not be updated. Please try again.'
    )
    if (ok) {
      setMarkEditor(null)
      showNotice('success', zh ? '划线已更新。' : 'Highlight updated.')
    }
  }

  const deleteMarkHighlight = async () => {
    if (!markEditor) return
    const id = markEditor.id
    const ok = await runPanelAction(
      () => onDeleteHighlight(id),
      zh ? '划线删除失败，请稍后重试。' : 'The highlight could not be deleted. Please try again.'
    )
    if (ok) {
      setMarkEditor(null)
      setHighlightEdit(null)
      showNotice('success', zh ? '划线已删除。' : 'Highlight deleted.')
    }
  }

  const savePanelHighlight = async () => {
    if (!highlightEdit) return
    const { id, note, color, tags } = highlightEdit
    const ok = await runPanelAction(
      () => onUpdateHighlight(id, { note: note.trim(), color, tags: normalizeNoteTags(tags) }),
      zh ? '划线更新失败，请稍后重试。' : 'The highlight could not be updated. Please try again.'
    )
    if (ok) {
      setHighlightEdit(null)
      showNotice('success', zh ? '划线已更新。' : 'Highlight updated.')
    }
  }

  const deletePanelHighlight = async (id: string) => {
    const ok = await runPanelAction(
      () => onDeleteHighlight(id),
      zh ? '划线删除失败，请稍后重试。' : 'The highlight could not be deleted. Please try again.'
    )
    if (ok) {
      setHighlightEdit(null)
      setMarkEditor(null)
      showNotice('success', zh ? '划线已删除。' : 'Highlight deleted.')
    }
  }

  const addBookmark = async (trigger: HTMLButtonElement) => {
    if (!section) return
    if (currentSectionBookmark) {
      setBookmarkEdit({
        id: currentSectionBookmark.id,
        label: currentSectionBookmark.label || '',
        color: normalizeColor(currentSectionBookmark.color)
      })
      openPanel('bookmarks', trigger)
      return
    }
    if (bookmarks.length >= MAX_BOOKMARKS_PER_BOOK) {
      showNotice('error', zh
        ? `单本书最多保存 ${MAX_BOOKMARKS_PER_BOOK} 个书签，请先清理一些旧书签。`
        : `A book can keep up to ${MAX_BOOKMARKS_PER_BOOK} bookmarks. Remove some before adding more.`)
      return
    }
    const ok = await runPanelAction(
      () => onSaveBookmark({
        chapterIndex: section.chapterIndex,
        offset: section.start,
        chapterTitle: section.title || undefined,
        snippet: buildBookmarkSnippet(body, 120),
        color: DEFAULT_HIGHLIGHT_COLOR
      }),
      zh ? '书签保存失败，请稍后重试。' : 'The bookmark could not be saved. Please try again.'
    )
    if (ok) {
      openPanel('bookmarks', trigger)
      showNotice('success', zh ? '已添加书签，可在书签列表补充备注。' : 'Bookmark added. Add a note from the bookmark list.')
    }
  }

  const saveBookmarkEditor = async () => {
    if (!bookmarkEdit) return
    const { id, label, color } = bookmarkEdit
    const ok = await runPanelAction(
      () => onUpdateBookmark(id, { label: label.trim(), color }),
      zh ? '书签更新失败，请稍后重试。' : 'The bookmark could not be updated. Please try again.'
    )
    if (ok) {
      setBookmarkEdit(null)
      showNotice('success', zh ? '书签已更新。' : 'Bookmark updated.')
    }
  }

  const deletePanelBookmark = async (id: string) => {
    const ok = await runPanelAction(
      () => onDeleteBookmark(id),
      zh ? '书签删除失败，请稍后重试。' : 'The bookmark could not be deleted. Please try again.'
    )
    if (ok) {
      if (bookmarkEdit?.id === id) setBookmarkEdit(null)
      showNotice('success', zh ? '书签已删除。' : 'Bookmark deleted.')
    }
  }

  const runSearch = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    const keyword = searchInput.trim().slice(0, MAX_SEARCH_TERM_LENGTH)
    setSearchKeyword(keyword)
    setActiveMatchOffset(null)
    setSearchMatches(keyword ? scanDocumentMatches(content, keyword) : [])
  }

  const isWideDesktop = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(min-width: 1280px)').matches)

  const jumpToMatch = (match: SearchMatch, keepPanel = isWideDesktop()) => {
    setActiveMatchOffset(match.offset)
    setPendingScrollTarget({ type: 'search', offset: match.offset })
    goToOffset(match.offset, false)
    if (!keepPanel) closePanel()
  }

  const activeSearchMatchIndex = useMemo(
    () => (activeMatchOffset === null ? -1 : searchMatches.findIndex(match => match.offset === activeMatchOffset)),
    [activeMatchOffset, searchMatches]
  )

  const stepSearchMatch = (delta: 1 | -1) => {
    if (searchMatches.length === 0) return
    const nextIndex = activeSearchMatchIndex < 0
      ? (delta > 0 ? 0 : searchMatches.length - 1)
      : (activeSearchMatchIndex + delta + searchMatches.length) % searchMatches.length
    jumpToMatch(searchMatches[nextIndex], true)
  }

  const jumpToHighlight = (record: NoteRecord) => {
    setPendingScrollTarget({ type: 'highlight', id: record.id })
    if (typeof record.offset === 'number' && Number.isFinite(record.offset)) {
      goToOffset(record.offset, false)
    } else if (typeof record.chapterIndex === 'number' && record.chapterIndex >= 0) {
      const target = sections.findIndex(item => item.chapterIndex === record.chapterIndex)
      if (target >= 0) goToSection(target, false)
    }
    setHighlightEdit(null)
    if (!isWideDesktop()) closePanel()
  }

  const handleEmptyImportFile = async (file?: File) => {
    if (!file || !onImportDocument || importingDocument) return
    setImportingDocument(true)
    try {
      const ok = await onImportDocument(file)
      if (ok) {
        showNotice('success', zh ? '电子书原文已导入，现在可以直接阅读与划线。' : 'Source text imported. You can now read and highlight here.')
      } else {
        showNotice('error', zh ? '未能导入该文件，请确认格式后重试。' : 'Could not import this file. Check its format and try again.')
      }
    } catch {
      showNotice('error', zh ? '导入电子书原文失败，请重试。' : 'Importing source text failed. Please try again.')
    } finally {
      setImportingDocument(false)
      if (importFileInputRef.current) importFileInputRef.current.value = ''
    }
  }

  if (sections.length === 0 || !section) {
    return (
      <div className="card py-14 text-center">
        <AppIcon name="file" tone="muted" size={48} className="mx-auto mb-4" />
        <h3 className="mb-2 text-lg font-bold">{zh ? '这本书还没有可阅读的原文' : 'No readable text yet'}</h3>
        <p className="mx-auto max-w-xl text-sm text-[var(--text-secondary)]">
          {zh
            ? '导入 EPUB、MOBI、AZW3、FB2、PDF、DOC、DOCX、HTML、RTF、TXT 或 Markdown 文件，即可在这里直接阅读原文、划线、写笔记并添加书签。'
            : 'Import an EPUB, MOBI, AZW3, FB2, PDF, DOC, DOCX, HTML, RTF, TXT, or Markdown file to read, highlight, annotate, and bookmark it here.'}
        </p>
        {onImportDocument && (
          <div className="mt-5 flex justify-center">
            <input
              ref={importFileInputRef}
              type="file"
              hidden
              accept={SUPPORTED_FILE_TYPES.join(',')}
              onChange={event => void handleEmptyImportFile(event.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => importFileInputRef.current?.click()}
              disabled={importingDocument}
              className="btn-primary min-h-11 gap-2 px-5 disabled:opacity-50"
            >
              <AppIcon name="download" size={17} />
              {importingDocument
                ? (zh ? '正在解析原文…' : 'Importing source…')
                : (zh ? '导入电子书原文' : 'Import e-book source')}
            </button>
          </div>
        )}
        {notice && (
          <p
            className={styles.readerToast}
            data-tone={notice.tone}
            role={notice.tone === 'error' ? 'alert' : 'status'}
          >
            {notice.text}
          </p>
        )}
      </div>
    )
  }

  const sectionLabel = section.title
    ? (section.continued ? (zh ? `${section.title}（续）` : `${section.title} (cont.)`) : section.title)
    : (zh ? `第 ${sectionIndex + 1} 页` : `Page ${sectionIndex + 1}`)

  const panelTabs: Array<{ key: PanelTab; label: string }> = [
    { key: 'toc', label: zh ? `目录（${flatTocItems.length}）` : `Contents (${flatTocItems.length})` },
    { key: 'highlights', label: zh ? `划线（${highlights.length}）` : `Highlights (${highlights.length})` },
    { key: 'bookmarks', label: zh ? `书签（${bookmarks.length}）` : `Bookmarks (${bookmarks.length})` },
    { key: 'search', label: zh ? '检索' : 'Search' }
  ]

  return (
    <div className={styles.reader} data-selection-owner="book-reader" data-reading-source-kind="original" data-reading-source-id={book.id}>
      <div ref={toolbarRef} className={styles.readerToolbar}>
        <div className={styles.sectionControls} role="group" aria-label={zh ? '章节导航' : 'Section navigation'}>
          <button
            type="button"
            onClick={() => goPrevious()}
            disabled={sectionIndex === 0}
            className={`${styles.readerTool} mac-glass`}
            aria-label={zh ? '上一节' : 'Previous section'}
            data-tip={zh ? '上一节（←）' : 'Previous section (←)'}
          >
            <AppIcon name="chevronLeft" size={17} />
          </button>
          <button
            type="button"
            onClick={() => goNext()}
            disabled={sectionIndex >= sections.length - 1}
            className={`${styles.readerTool} mac-glass`}
            aria-label={zh ? '下一节' : 'Next section'}
            data-tip={zh ? '下一节（→）' : 'Next section (→)'}
          >
            <AppIcon name="chevronRight" size={17} />
          </button>
          <div className={styles.sectionPosition}>
            <p className="truncate text-sm font-semibold" title={sectionLabel}>{sectionLabel}</p>
            <span className="text-xs text-[var(--text-secondary)]">
              {zh ? `第 ${sectionIndex + 1}/${sections.length} 节 · 已读 ${progressPercentage}%` : `Section ${sectionIndex + 1}/${sections.length} · ${progressPercentage}% read`}
            </span>
          </div>
        </div>
        <div className={styles.readerActions} role="group" aria-label={zh ? '原文工具' : 'Reading tools'}>
          <div className={`${styles.fontGroup} mac-glass`} role="group" aria-label={zh ? '阅读字号' : 'Reading font size'}>
            <button
              type="button"
              onClick={() => setFontSize(size => clampReaderFontSize(size - 1))}
              className={styles.readerTool}
              aria-label={zh ? '缩小字号' : 'Decrease font size'}
              data-tip={zh ? '缩小字号' : 'Decrease font size'}
            >
              <AppIcon name="minus" size={16} />
            </button>
            <button
              type="button"
              onClick={() => setFontSize(size => clampReaderFontSize(size + 1))}
              className={styles.readerTool}
              aria-label={zh ? '放大字号' : 'Increase font size'}
              data-tip={zh ? '放大字号' : 'Increase font size'}
            >
              <AppIcon name="plus" size={16} />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setTheme(current => current === 'light' ? 'paper' : current === 'paper' ? 'dark' : 'light')}
            className={`${styles.readerTool} mac-glass`}
            aria-label={zh ? '切换阅读背景' : 'Switch reading background'}
            data-tip={zh ? '切换阅读背景' : 'Switch reading background'}
          >
            <AppIcon name="eye" size={15} />
            <span className={styles.toolLabel}>{theme === 'light' ? (zh ? '白底' : 'Light') : theme === 'paper' ? (zh ? '纸张' : 'Paper') : (zh ? '夜间' : 'Night')}</span>
          </button>
          <button
            type="button"
            onClick={event => void addBookmark(event.currentTarget)}
            disabled={panelBusy}
            className={`${styles.readerTool} mac-glass`}
            aria-pressed={Boolean(currentSectionBookmark)}
            aria-label={currentSectionBookmark
              ? (zh ? '本节已有书签，打开书签列表' : 'This section is bookmarked; open the list')
              : (zh ? '在本节添加书签' : 'Bookmark this section')}
            data-tip={currentSectionBookmark
              ? (zh ? '本节已有书签' : 'Bookmarked')
              : (zh ? '添加书签' : 'Add bookmark')}
          >
            <AppIcon name="bookMarked" tone={currentSectionBookmark ? 'accent' : 'inherit'} size={15} />
            <span className={styles.toolLabel}>{zh ? '书签' : 'Bookmark'}</span>
          </button>
          <button
            type="button"
            onClick={event => (showPanel && panelTab === 'search' ? closePanel() : openPanel('search', event.currentTarget))}
            className={`${styles.readerTool} mac-glass`}
            aria-controls={showPanel ? panelId : undefined}
            aria-label={zh ? '在全书中检索' : 'Search in this book'}
            data-tip={zh ? '在全书中检索' : 'Search in this book'}
          >
            <AppIcon name="search" size={15} />
          </button>
          <button
            type="button"
            onClick={event => (showPanel ? closePanel() : openPanel(panelTab, event.currentTarget))}
            className={`${styles.readerTool} mac-glass`}
            aria-label={zh ? '目录与笔记' : 'Contents'}
            aria-expanded={showPanel}
            aria-controls={showPanel ? panelId : undefined}
            data-tip={zh ? '目录与笔记' : 'Contents'}
          >
            <AppIcon name="library" size={15} />
            <span className={styles.toolLabel}>{zh ? '目录与笔记' : 'Contents'}</span>
          </button>
        </div>
        <button
          type="button"
          className={`btn-primary ${styles.assistantTool}`}
          onClick={() => requestAssistantOpen({ bookId: book.id })}
          aria-label={zh ? 'AI 助读' : 'AI reading assistant'}
          data-tip={zh ? 'AI 助读' : 'AI reading assistant'}
        >
          <AppIcon name="sparkles" size={16} />
          <span className={styles.toolLabel}>{zh ? 'AI 助读' : 'Assistant'}</span>
        </button>
        <div className={styles.readerProgress} aria-hidden="true"><span /></div>
      </div>

      <div className={styles.readerLayout} data-panel-open={showPanel || undefined}>
        <article
          ref={articleRef}
          onMouseUp={event => {
            event.stopPropagation()
            captureSelection()
          }}
          onTouchEnd={event => {
            event.stopPropagation()
            window.requestAnimationFrame(captureSelection)
          }}
          onKeyUp={event => {
            if (event.shiftKey && event.key.startsWith('Arrow')) captureSelection()
          }}
          className={`reader-page ${styles.paper}`}
          data-paper={theme}
        >
          <h3 className={styles.sectionTitle} data-untitled={!section.title || undefined}>{sectionLabel}</h3>
          <div
            ref={readerBodyRef}
            className={`reader-document-body reader-typography ${styles.documentBody}`}
            data-reader-theme={theme}
            data-active-search-offset={activeMatchOffset ?? undefined}
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.9 }}
            onClick={event => {
              const marker = (event.target as Element | null)?.closest<HTMLElement>('[data-reader-highlight]')
              if (!marker) return
              let id = marker.dataset.readerHighlight || ''
              try { id = decodeURIComponent(id) } catch { /* keep the raw id */ }
              const record = highlights.find(item => item.id === id)
              if (record) openMarkEditor(record, marker)
            }}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              const marker = (event.target as Element | null)?.closest<HTMLElement>('[data-reader-highlight]')
              if (!marker) return
              event.preventDefault()
              let id = marker.dataset.readerHighlight || ''
              try { id = decodeURIComponent(id) } catch { /* keep the raw id */ }
              const record = highlights.find(item => item.id === id)
              if (record) openMarkEditor(record, marker)
            }}
          >
            <MarkdownRenderer
              content={body}
              className="reader-structured-markdown"
              lang={lang}
              headingOffsetBase={headingOffsetBase}
              headingOffsets={headingOffsets}
            />
          </div>
          <p className={`reader-help ${styles.paperHelp}`}>
            {zh
              ? '选中文字即可划线、写笔记或开始闪练。点击已有划线可编辑颜色、备注和标签。'
              : 'Select text to highlight, add a note, or start a quick practice. Choose an existing highlight to edit its color, note, and tags.'}
          </p>
        </article>

        {showPanel && <div className={styles.panelBackdrop} aria-hidden="true" />}
        {showPanel && (
          <div
            id={panelId}
            ref={panelRef}
            data-testid="reader-panel"
            role="dialog"
            aria-modal={compactPanel || undefined}
            aria-label={zh ? '目录与笔记' : 'Contents and annotations'}
            className={styles.readerPanel}
          >
            <div className={styles.panelHeader}>
              {panelTabs.map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setPanelTab(tab.key)}
                  aria-pressed={panelTab === tab.key}
                  title={tab.label}
                  className={styles.panelTab}
                >
                  {tab.label}
                </button>
              ))}
              <button
                type="button"
                ref={panelCloseRef}
                onClick={() => closePanel()}
                className={`icon-button ${styles.panelClose}`}
                aria-label={zh ? '关闭面板' : 'Close panel'}
              >
                <AppIcon name="close" size={17} />
              </button>
            </div>
            <div className={styles.panelBody}>
              {panelTab === 'toc' && (
                <ul className="space-y-0.5">
                  {flatTocItems.slice(0, TOC_RENDER_LIMIT).map((item, index) => (
                    <li key={`${item.chapterIndex}-${item.sectionIndex}-${index}`}>
                      <button
                        type="button"
                        onClick={() => {
                          goToTocItem(item.sectionIndex, item.offset)
                          if (!isWideDesktop()) closePanel()
                        }}
                        aria-current={index === activeTocIndex ? 'location' : undefined}
                        style={{ paddingLeft: `${12 + Math.min(item.depth, 5) * 14}px` }}
                        className={`w-full rounded-lg py-2 pr-3 text-left leading-snug ${item.depth === 0 ? 'text-sm font-medium' : 'text-[13px]'} ${index === activeTocIndex ? 'bg-[var(--accent)]/15 font-semibold text-[var(--accent)]' : 'text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'}`}
                      >
                        {item.title || (zh ? '正文' : 'Text')}
                      </button>
                    </li>
                  ))}
                  {flatTocItems.length > TOC_RENDER_LIMIT && (
                    <li className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                      {zh ? `仅显示前 ${TOC_RENDER_LIMIT} 条目录，可用左右方向键继续翻页。` : `Showing the first ${TOC_RENDER_LIMIT} entries. Use the arrow keys to keep reading.`}
                    </li>
                  )}
                </ul>
              )}

              {panelTab === 'highlights' && (
                highlights.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-[var(--text-secondary)]">
                    {zh ? '还没有划线。选中原文即可添加。' : 'No highlights yet. Select text to add one.'}
                  </p>
                ) : (
                  <div>
                    <div className="mb-2 space-y-2 rounded-lg bg-[var(--bg-secondary)] p-2">
                      <select
                        value={String(chapterFilter)}
                        onChange={event => {
                          const value = event.target.value
                          setChapterFilter(value === 'all' || value === 'none' ? value : Number(value))
                        }}
                        aria-label={zh ? '按章节筛选划线' : 'Filter highlights by chapter'}
                        className="input-field !py-1.5 text-xs"
                      >
                        <option value="all">{zh ? `全部章节（${highlights.length}）` : `All chapters (${highlights.length})`}</option>
                        {chapterOptions.map(option => (
                          <option key={option.index} value={String(option.index)}>{option.title}</option>
                        ))}
                        {hasUnassignedHighlights && (
                          <option value="none">{zh ? '未标注章节' : 'No chapter'}</option>
                        )}
                      </select>
                      {highlightTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {[null, ...highlightTags].map(tag => (
                            <button
                              key={tag ?? '__all__'}
                              type="button"
                              onClick={() => setTagFilter(tag)}
                              aria-pressed={tagFilter === tag}
                              className={`rounded-full px-2 py-0.5 text-xs transition ${
                                tagFilter === tag
                                  ? 'bg-[var(--accent)] text-[var(--mac-on-accent,#fff)]'
                                  : 'bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {tag ?? (zh ? '全部标签' : 'All tags')}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {visibleHighlights.length === 0 ? (
                      <p className="px-3 py-6 text-center text-sm text-[var(--text-secondary)]">
                        {zh ? '当前筛选条件下没有划线，换个章节或标签试试。' : 'No highlights match this filter. Try another chapter or tag.'}
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {visibleHighlights.slice().reverse().map(record => {
                          const color = normalizeColor(record.color)
                          const noteText = noteTextOf(record)
                          const recordTags = normalizeNoteTags(record.tags)
                          const editing = highlightEdit?.id === record.id
                          return (
                            <li key={record.id} className="rounded-lg bg-[var(--bg-secondary)] p-3">
                              <div className="mb-1 flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => jumpToHighlight(record)}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                  aria-label={zh ? '回到原文位置' : 'Jump to source'}
                                  data-tip={zh ? '回到原文位置' : 'Jump to source'}
                                >
                                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${HIGHLIGHT_DOT_CLASSES[color]}`} aria-hidden />
                                  <span className="min-w-0 truncate text-xs text-[var(--text-secondary)]">
                                    {record.chapterTitle || (zh ? '未标注章节' : 'No chapter')} · {new Date(record.createdAt).toLocaleDateString()}
                                  </span>
                                </button>
                                <span className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setHighlightEdit(editing ? null : { id: record.id, note: noteText, color, tags: recordTags })}
                                    className="icon-button h-7 w-7"
                                    aria-label={zh ? '编辑划线' : 'Edit highlight'}
                                    data-tip={zh ? '编辑备注与颜色' : 'Edit note and color'}
                                  >
                                    <AppIcon name="edit" size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void deletePanelHighlight(record.id)}
                                    disabled={panelBusy}
                                    className="icon-button h-7 w-7 text-red-500 disabled:opacity-50"
                                    aria-label={zh ? '删除划线' : 'Delete highlight'}
                                    data-tip={zh ? '删除划线' : 'Delete highlight'}
                                  >
                                    <AppIcon name="trash" size={14} />
                                  </button>
                                </span>
                              </div>
                              <p className="whitespace-pre-wrap text-sm">{record.quote}</p>
                              {noteText && <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{noteText}</p>}
                              {recordTags.length > 0 && (
                                <ul className="mt-1.5 flex flex-wrap items-center gap-1">
                                  {recordTags.map(tag => (
                                    <li key={tag} className="rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                      {tag}
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {editing && highlightEdit && (
                                <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2">
                                  <textarea
                                    value={highlightEdit.note}
                                    onChange={event => setHighlightEdit({ ...highlightEdit, note: event.target.value })}
                                    maxLength={MAX_HIGHLIGHT_NOTE_CHARS}
                                    placeholder={zh ? '这段原文对你的意义（可留空）' : 'Your note for this passage (optional)'}
                                    className="input-field mb-2 min-h-[70px] text-sm"
                                  />
                                  <div className="mb-2">
                                    <TagEditor
                                      tags={highlightEdit.tags}
                                      onChange={next => setHighlightEdit({ ...highlightEdit, tags: next })}
                                      zh={zh}
                                      disabled={panelBusy}
                                      suggestions={highlightTags}
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <HighlightColorPicker
                                      value={highlightEdit.color}
                                      onChange={next => setHighlightEdit({ ...highlightEdit, color: next })}
                                      zh={zh}
                                      disabled={panelBusy}
                                    />
                                    <span className="flex items-center gap-2">
                                      <button type="button" onClick={() => setHighlightEdit(null)} className="btn-secondary !px-2.5 !py-1.5 !text-xs">
                                        {zh ? '取消' : 'Cancel'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void savePanelHighlight()}
                                        disabled={panelBusy}
                                        className="btn-primary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
                                      >
                                        {zh ? '保存' : 'Save'}
                                      </button>
                                    </span>
                                  </div>
                                </div>
                              )}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )
              )}

              {panelTab === 'bookmarks' && (
                bookmarks.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-[var(--text-secondary)]">
                    {zh ? '还没有书签。点工具栏的「书签」即可标记当前这一节。' : 'No bookmarks yet. Use “Bookmark” in the toolbar to mark this section.'}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {bookmarks.slice().reverse().map(bookmark => {
                      const color = normalizeColor(bookmark.color)
                      const editing = bookmarkEdit?.id === bookmark.id
                      return (
                        <li key={bookmark.id} className="rounded-lg bg-[var(--bg-secondary)] p-3">
                          <div className="mb-1 flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                goToOffset(bookmark.offset)
                                setBookmarkEdit(null)
                                closePanel()
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              aria-label={zh ? '回到书签位置' : 'Jump to bookmark'}
                              data-tip={zh ? '回到书签位置' : 'Jump to bookmark'}
                            >
                              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${HIGHLIGHT_DOT_CLASSES[color]}`} aria-hidden />
                              <span className="min-w-0 truncate text-xs text-[var(--text-secondary)]">
                                {bookmark.chapterTitle || (zh ? '未标注章节' : 'No chapter')} · {new Date(bookmark.createdAt).toLocaleDateString()}
                              </span>
                            </button>
                            <span className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setBookmarkEdit(editing ? null : { id: bookmark.id, label: bookmark.label || '', color })}
                                className="icon-button h-7 w-7"
                                aria-label={zh ? '编辑书签' : 'Edit bookmark'}
                                data-tip={zh ? '编辑备注与颜色' : 'Edit note and color'}
                              >
                                <AppIcon name="edit" size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => void deletePanelBookmark(bookmark.id)}
                                disabled={panelBusy}
                                className="icon-button h-7 w-7 text-red-500 disabled:opacity-50"
                                aria-label={zh ? '删除书签' : 'Delete bookmark'}
                                data-tip={zh ? '删除书签' : 'Delete bookmark'}
                              >
                                <AppIcon name="trash" size={14} />
                              </button>
                            </span>
                          </div>
                          <p className="text-sm">{bookmark.snippet}</p>
                          {bookmark.label && <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{bookmark.label}</p>}
                          {editing && bookmarkEdit && (
                            <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2">
                              <textarea
                                value={bookmarkEdit.label}
                                onChange={event => setBookmarkEdit({ ...bookmarkEdit, label: event.target.value })}
                                maxLength={MAX_BOOKMARK_LABEL_CHARS}
                                placeholder={zh ? '书签备注（可留空）' : 'Bookmark note (optional)'}
                                className="input-field mb-2 min-h-[60px] text-sm"
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <HighlightColorPicker
                                  value={bookmarkEdit.color}
                                  onChange={next => setBookmarkEdit({ ...bookmarkEdit, color: next })}
                                  zh={zh}
                                  disabled={panelBusy}
                                />
                                <span className="flex items-center gap-2">
                                  <button type="button" onClick={() => setBookmarkEdit(null)} className="btn-secondary !px-2.5 !py-1.5 !text-xs">
                                    {zh ? '取消' : 'Cancel'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void saveBookmarkEditor()}
                                    disabled={panelBusy}
                                    className="btn-primary !px-2.5 !py-1.5 !text-xs disabled:opacity-50"
                                  >
                                    {zh ? '保存' : 'Save'}
                                  </button>
                                </span>
                              </div>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )
              )}

              {panelTab === 'search' && (
                <div className="p-1">
                  <form onSubmit={runSearch} className="flex items-center gap-2">
                    <input
                      ref={searchInputRef}
                      value={searchInput}
                      onChange={event => setSearchInput(event.target.value)}
                      maxLength={MAX_SEARCH_TERM_LENGTH}
                      placeholder={zh ? '在全书中检索关键词' : 'Search this book'}
                      aria-label={zh ? '检索关键词' : 'Search term'}
                      className="input-field text-sm"
                    />
                    <button type="submit" className="btn-primary shrink-0 !px-3 !py-2 !text-xs">
                      {zh ? '检索' : 'Search'}
                    </button>
                  </form>
                  {searchKeyword && (
                    <div className="mt-3">
                      {searchMatches.length === 0 ? (
                        <p className="px-2 py-6 text-center text-sm text-[var(--text-secondary)]">
                          {zh ? `没有找到「${searchKeyword}」。` : `No matches for “${searchKeyword}”.`}
                        </p>
                      ) : (
                        <>
                          <div className="mb-2 flex items-center justify-between gap-2 px-1">
                            <p className="text-xs text-[var(--text-secondary)]">
                              {zh
                                ? `找到 ${searchMatches.length} 处${searchMatches.length >= MAX_SEARCH_MATCHES ? `（仅显示前 ${MAX_SEARCH_MATCHES} 处）` : ''}`
                                : `${searchMatches.length} match${searchMatches.length > 1 ? 'es' : ''}${searchMatches.length >= MAX_SEARCH_MATCHES ? ` (first ${MAX_SEARCH_MATCHES} shown)` : ''}`}
                            </p>
                            <div className="flex items-center gap-1" role="group" aria-label={zh ? '切换匹配项' : 'Step through matches'}>
                              <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                                {activeSearchMatchIndex >= 0 ? activeSearchMatchIndex + 1 : 0}/{searchMatches.length}
                              </span>
                              <button
                                type="button"
                                onClick={() => stepSearchMatch(-1)}
                                className="icon-button h-7 w-7"
                                aria-label={zh ? '上一处匹配' : 'Previous match'}
                                data-tip={zh ? '上一处匹配' : 'Previous match'}
                              >
                                <AppIcon name="chevronLeft" size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => stepSearchMatch(1)}
                                className="icon-button h-7 w-7"
                                aria-label={zh ? '下一处匹配' : 'Next match'}
                                data-tip={zh ? '下一处匹配' : 'Next match'}
                              >
                                <AppIcon name="chevronRight" size={14} />
                              </button>
                            </div>
                          </div>
                          <ul className="space-y-1">
                            {searchMatches.map(match => (
                              <li key={match.offset}>
                                <button
                                  type="button"
                                  onClick={() => jumpToMatch(match)}
                                  aria-current={match.offset === activeMatchOffset ? 'true' : undefined}
                                  className={`w-full rounded-lg px-2 py-2 text-left text-xs ${
                                    match.offset === activeMatchOffset
                                      ? 'bg-[var(--accent)]/12 font-medium text-[var(--accent)]'
                                      : 'hover:bg-[var(--bg-secondary)]'
                                  }`}
                                >
                                  {match.snippet}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {selection && (
        <div
          ref={selectionPanelRef}
          className={`${styles.readerPopover} ${noteComposerOpen ? styles.notePopover : styles.selectionPopover} mac-glass`}
        >
          {noteComposerOpen ? (
            <div className="p-3">
              <p className="mb-2 max-h-20 overflow-y-auto whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{selection.text}</p>
              <textarea
                value={noteDraft}
                onChange={event => setNoteDraft(event.target.value)}
                maxLength={MAX_HIGHLIGHT_NOTE_CHARS}
                autoFocus
                placeholder={zh ? '写下这段原文对你的意义（可留空）' : 'Add your note for this passage (optional)'}
                className="input-field mb-2 min-h-[84px] text-sm"
              />
              <div className="mb-2">
                <TagEditor
                  tags={selectionTags}
                  onChange={setSelectionTags}
                  zh={zh}
                  disabled={saving}
                  suggestions={highlightTags}
                />
              </div>
              <div className="mb-2">
                <HighlightColorPicker value={selectionColor} onChange={setSelectionColor} zh={zh} disabled={saving} />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={clearSelection} className="btn-secondary !px-3 !py-2 !text-xs">
                  {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => void saveHighlight(true)}
                  disabled={saving}
                  className="btn-primary !px-3 !py-2 !text-xs disabled:opacity-50"
                >
                  {saving ? (zh ? '保存中...' : 'Saving...') : (zh ? '保存划线笔记' : 'Save highlight')}
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.selectionActions} role="group" aria-label={zh ? '选中文字操作' : 'Selected text actions'}>
              <button
                type="button"
                onClick={askAssistantAboutSelection}
                className="btn-primary gap-1.5 !px-3 !py-2 !text-xs"
                aria-label={zh ? '向费曼小助手提问' : 'Ask Feynman Assistant'}
              >
                <AppIcon name="sparkles" size={15} />
                {zh ? '问小助手' : 'Ask'}
              </button>
              <HighlightColorPicker value={selectionColor} onChange={setSelectionColor} zh={zh} disabled={saving} />
              <span className="h-5 w-px bg-[var(--border)]" aria-hidden />
              {onPracticeSelection && (
                <button
                  type="button"
                  onClick={() => {
                    const index = body.indexOf(selection.text)
                    onPracticeSelection({
                      text: selection.text,
                      source: createSelectionSource(
                        { kind: 'original', bookId: book.id, offset: selection.offset ?? (index >= 0 ? bodyStart + index : bodyStart) },
                        section?.title || book.name,
                        selection.text
                      )
                    })
                    clearSelection()
                  }}
                  className="btn-secondary min-h-11 gap-1.5 !px-3 !text-xs"
                >
                  <AppIcon name="graduation" size={15} />
                  {zh ? '讲清这段' : 'Explain this'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void saveHighlight(false)}
                disabled={saving}
                className="btn-secondary gap-1.5 !px-3 !py-2 !text-xs disabled:opacity-50"
              >
                <AppIcon name="pin" tone="amber" size={15} />
                {saving ? (zh ? '保存中...' : 'Saving...') : (zh ? '划线' : 'Highlight')}
              </button>
              <button
                type="button"
                onClick={() => setNoteComposerOpen(true)}
                className="btn-primary gap-1.5 !px-3 !py-2 !text-xs"
              >
                <AppIcon name="note" size={15} />
                {zh ? '划线并写笔记' : 'Highlight + note'}
              </button>
              <button
                type="button"
                onClick={() => void copySelectedText()}
                className="btn-secondary gap-1.5 !px-3 !py-2 !text-xs"
                aria-label={zh ? '复制选中原文' : 'Copy selected text'}
              >
                <AppIcon name="clipboard" size={15} />
                {zh ? '复制' : 'Copy'}
              </button>
            </div>
          )}
        </div>
      )}

      {markEditor && (
        <div
          ref={markPanelRef}
          className={`${styles.readerPopover} ${styles.notePopover} mac-glass p-3`}
        >
          {(() => {
            const record = highlights.find(item => item.id === markEditor.id)
            if (!record) return null
            return (
              <>
                <p className="mb-2 max-h-20 overflow-y-auto whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{record.quote}</p>
                <textarea
                  value={markEditor.note}
                  onChange={event => setMarkEditor({ ...markEditor, note: event.target.value })}
                  maxLength={MAX_HIGHLIGHT_NOTE_CHARS}
                  placeholder={zh ? '这段原文对你的意义（可留空）' : 'Your note for this passage (optional)'}
                  className="input-field mb-2 min-h-[76px] text-sm"
                />
                <div className="mb-2">
                  <TagEditor
                    tags={markEditor.tags}
                    onChange={next => setMarkEditor({ ...markEditor, tags: next })}
                    zh={zh}
                    disabled={panelBusy}
                    suggestions={highlightTags}
                  />
                </div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <HighlightColorPicker
                    value={markEditor.color}
                    onChange={next => setMarkEditor({ ...markEditor, color: next })}
                    zh={zh}
                    disabled={panelBusy}
                  />
                  <button
                    type="button"
                    onClick={() => setMarkEditor(null)}
                    className="icon-button h-7 w-7"
                    aria-label={zh ? '关闭划线面板' : 'Close highlight panel'}
                  >
                    <AppIcon name="close" size={14} />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void deleteMarkHighlight()}
                    disabled={panelBusy}
                    className="btn-secondary gap-1.5 !px-2.5 !py-1.5 !text-xs !text-red-500 disabled:opacity-50"
                  >
                    <AppIcon name="trash" size={14} />
                    {zh ? '删除划线' : 'Delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveMarkEditor()}
                    disabled={panelBusy}
                    className="btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-50"
                  >
                    {zh ? '保存' : 'Save'}
                  </button>
                </div>
              </>
            )
          })()}
        </div>
      )}

      {notice && (
        <div
          className={styles.readerToast}
          data-tone={notice.tone}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="icon-button h-6 w-6 shrink-0"
            aria-label={zh ? '关闭提示' : 'Dismiss notice'}
          >
            <AppIcon name="close" size={13} />
          </button>
        </div>
      )}

      <div className={styles.sectionFooter}>
        <button
          type="button"
          onClick={goPrevious}
          disabled={sectionIndex === 0}
          className="btn-secondary min-h-11 gap-2 text-sm disabled:opacity-40"
        >
          <AppIcon name="arrowLeft" size={16} />
          {zh ? '上一节' : 'Previous'}
        </button>
        <span className={styles.documentSummary}>
          {zh
            ? `${content.length.toLocaleString()} 字符全文 · ${highlights.length} 条划线 · ${bookmarks.length} 个书签`
            : `${content.length.toLocaleString()} characters · ${highlights.length} highlights · ${bookmarks.length} bookmarks`}
        </span>
        <button
          type="button"
          onClick={goNext}
          disabled={sectionIndex >= sections.length - 1}
          className="btn-primary min-h-11 gap-2 text-sm disabled:opacity-40"
        >
          {zh ? '下一节' : 'Next'}
          <AppIcon name="arrowRight" size={16} />
        </button>
      </div>
    </div>
  )
}
