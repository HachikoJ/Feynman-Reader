'use client'

import { useState, useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  Book,
  BookStatus,
  BookTag,
  addBook,
  deleteBook,
  flushPendingStoreWrites,
  getAllCategories,
  getAllTags,
  getBookOrganizationSnapshot,
  getBookLists,
  getBooks,
  getSettings,
  reloadBookFromPersistence,
  reloadBookOrganizationFromPersistence,
  reloadBooksFromPersistence,
  restoreBook,
  restoreBookOrganizationSnapshot,
  updateBook
} from '@/lib/store'
import { logger } from '@/lib/logger'
import { Language, t } from '@/lib/i18n'
import { LEARNING_PHASES } from '@/lib/feynman-prompts'
import { AI_OUTPUT_INCOMPLETE, createDeepSeekClient, generateBookTags } from '@/lib/deepseek'
import { AI_REQUEST_CANCELLED, AI_TASK_BUSY } from '@/lib/aiRequestManager'
import { AlertCircle, ChartNoAxesCombined, ChevronDown, ChevronRight, LayoutGrid, List, Tag, X } from 'lucide-react'
import DocumentUpload from './DocumentUpload'
import HighlightImportDialog from './HighlightImportDialog'
import QuickPractice, { type QuickPracticeSelection } from './QuickPractice'
import { createSelectionSource } from '@/lib/selectionSources'
import { validateBookName, validateAuthorName, validateContent, sanitizeTextInput, detectMaliciousContent } from '@/lib/validation'
import { undoRedoManager, createDeleteBookAction, createBatchDeleteBooksAction } from '@/lib/undoRedo'
import { getSafeImageSrc } from '@/lib/safeUrl'
import { MAX_TAG_LENGTH } from '@/lib/dataLimits'
import AppIcon from './AppIcon'
import BookListManager from './BookListManager'
import { LibraryAnalytics } from './Charts'
import MobileSwipeCard from './MobileSwipeCard'
import { VirtualList } from './VirtualList'
import { showAppAlert } from '@/lib/appDialog'
import { tokendanceRecoveryMessage } from '@/lib/tokendance'
import { openAssistantWithPrompt } from '@/lib/assistantEvents'
import { useAccountAccess } from './AuthGuard'
import { keepTaskDialogFocus, useTaskDialogFocus } from './useTaskDialogFocus'

interface Props {
  lang: Language
  onSelectBook: (book: Book, initialTab?: 'reader' | 'notes' | 'practice') => void
  onOpenSettings?: () => void
  sidebarSlot?: HTMLElement | null
  toolbarSlot?: HTMLElement | null
  dockSlot?: HTMLElement | null
  onSidebarSelection?: () => void
  focusSearchRequest?: number
}

type TabFilter = 'all' | BookStatus
type ViewMode = 'grid' | 'list'
type SortOption = 'updated' | 'title' | 'score' | 'progress'

function ShelfDialog({
  onClose,
  disabled = false,
  className,
  labelledBy,
  children
}: {
  onClose: () => void
  disabled?: boolean
  className: string
  labelledBy?: string
  children: React.ReactNode
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useTaskDialogFocus(dialogRef)
  return (
    <div className="modal-overlay" onClick={() => { if (!disabled) onClose() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={className}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing && !disabled) {
            event.stopPropagation()
            onClose()
            return
          }
          keepTaskDialogFocus(event)
        }}
      >
        {children}
      </div>
    </div>
  )
}

const categoryLabelsEn: Record<string, string> = {
  '社科': 'Social Science',
  '心理': 'Psychology',
  '文学': 'Literature',
  '科技': 'Technology',
  '经管': 'Business',
  '历史': 'History',
  '哲学': 'Philosophy',
  '艺术': 'Arts',
  '生活': 'Lifestyle',
  '教育': 'Education',
  '其他': 'Other'
}

/** 六阶段学习（费曼流程）进度，与原文阅读进度分开统计。 */
export function getBookshelfProgressPercentage(book: Pick<Book, 'currentPhase'>): number {
  return Math.min(100, Math.max(0, (book.currentPhase / LEARNING_PHASES.length) * 100))
}

/**
 * 原文阅读进度：有导入原文并按节阅读过的书才有这个指标，
 * 与费曼阶段进度、AI 评分是三件事，不能互相替代。
 */
export function getBookReadingPercentage(book: Pick<Book, 'readingProgress' | 'chapters'>): number | null {
  const percentage = book.readingProgress?.percentage
  if (typeof percentage !== 'number' || !Number.isFinite(percentage)) return null
  const currentPage = book.readingProgress?.currentPage ?? 0
  if (percentage <= 0 && currentPage <= 0) return null
  return Math.min(100, Math.max(0, Math.round(percentage)))
}

export function scoreReviewPriority(book: Pick<Book, 'status' | 'currentPhase' | 'bestScore' | 'practiceRecords' | 'qaPracticeRecords' | 'updatedAt' | 'createdAt'>, now = Date.now()): number {
  const weakAnswers = (book.qaPracticeRecords || []).reduce((count, record) => count + record.questions.filter(question => question.score !== undefined && question.score < 70).length, 0)
  const lastPracticeAt = (book.practiceRecords || []).reduce((latest, record) => Math.max(latest, record.createdAt), 0)
  const daysSinceActivity = Math.max(0, now - Math.max(lastPracticeAt, book.updatedAt || book.createdAt)) / 86_400_000
  const unfinished = Math.max(0, LEARNING_PHASES.length - book.currentPhase)
  const statusWeight = book.status === 'reading' ? 30 : book.status === 'finished' ? 15 : -40
  return weakAnswers * 100 + unfinished * 18 + statusWeight + Math.min(45, Math.floor(daysSinceActivity * 3)) + Math.max(0, 80 - book.bestScore)
}

export default function Bookshelf({ lang, onSelectBook, onOpenSettings, sidebarSlot, toolbarSlot, dockSlot, onSidebarSelection, focusSearchRequest = 0 }: Props) {
  const { isAuthenticated, requestLogin } = useAccountAccess()
  const [books, setBooks] = useState<Book[]>([])
  const [quickPractice, setQuickPractice] = useState<{ book: Book; selection?: QuickPracticeSelection } | null>(null)
  const [activeTab, setActiveTab] = useState<TabFilter>('all')

  // 分类列表
  const categories = ['社科', '心理', '文学', '科技', '经管', '历史', '哲学', '艺术', '生活', '教育', '其他']
  const [viewMode, setViewMode] = useState<ViewMode>('grid')
  const [sortBy, setSortBy] = useState<SortOption>('updated')
  const [showAddModal, setShowAddModal] = useState(false)
  const [editingBook, setEditingBook] = useState<Book | null>(null)
  const addBookButton = useRef<HTMLButtonElement>(null)
  const bookDialog = useRef<HTMLDivElement>(null)
  const bookDialogTrigger = useRef<HTMLElement | null>(null)
  const bookDialogOpen = showAddModal || Boolean(editingBook)
  const [newBookName, setNewBookName] = useState('')
  const [newBookAuthor, setNewBookAuthor] = useState('')
  const [newBookDesc, setNewBookDesc] = useState('')
  const [newBookCover, setNewBookCover] = useState('')
  const [showCharts, setShowCharts] = useState(false)
  const [showBookLists, setShowBookLists] = useState(false)
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [generatingTags, setGeneratingTags] = useState(false)
  const [tagGenerationError, setTagGenerationError] = useState<string | null>(null)
  const [showTagFilter, setShowTagFilter] = useState(false)
  const [showDocumentUpload, setShowDocumentUpload] = useState(false)
  const [droppedUploadFile, setDroppedUploadFile] = useState<File | null>(null)
  const [isShelfDragging, setIsShelfDragging] = useState(false)
  const dragDepthRef = useRef(0)
  const [showHighlightImport, setShowHighlightImport] = useState(false)
  const [deleteConfirmBook, setDeleteConfirmBook] = useState<Book | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const coverReaderRef = useRef<FileReader | null>(null)
  const [readingCover, setReadingCover] = useState(false)
  const [coverError, setCoverError] = useState<string | null>(null)

  // P0 新增：搜索功能
  const [searchQuery, setSearchQuery] = useState('')
  const [searchValue, setSearchValue] = useState('')
  const [searchHistory, setSearchHistory] = useState<string[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [selectedListId, setSelectedListId] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  
  // 批量管理相关状态
  const [batchMode, setBatchMode] = useState(false)
  const [selectedBooks, setSelectedBooks] = useState<Set<string>>(new Set())
  const [showBatchDeleteConfirm, setShowBatchDeleteConfirm] = useState(false)
  
  // 标签管理相关状态
  const [editingTags, setEditingTags] = useState<BookTag[]>([])
  const [newTagName, setNewTagName] = useState('')
  const [newTagCategory, setNewTagCategory] = useState('社科')
  const [customCategory, setCustomCategory] = useState('') // 自定义分类名
  const [showTagManagement, setShowTagManagement] = useState(false)
  const [editingGlobalTag, setEditingGlobalTag] = useState<BookTag | null>(null)
  const [newGlobalTagName, setNewGlobalTagName] = useState('')
  const [newGlobalTagCategory, setNewGlobalTagCategory] = useState('')
  const [mutatingBooks, setMutatingBooks] = useState(false)
  const bookMutationInFlightRef = useRef(false)
  const [savingBook, setSavingBook] = useState(false)
  const bookSaveInFlightRef = useRef(false)
  const [tagToDelete, setTagToDelete] = useState<BookTag | null>(null)
  const [virtualListMetrics, setVirtualListMetrics] = useState({ itemHeight: 210, height: 640 })
  const getCategoryLabel = (category: string) => lang === 'zh' ? category : (categoryLabelsEn[category] || category)
  
  const descTextareaRef = useRef<HTMLTextAreaElement>(null)

  // 自动调整 textarea 高度
  const autoResizeTextarea = (textarea: HTMLTextAreaElement | null) => {
    if (textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = textarea.scrollHeight + 'px'
    }
  }

  const handleDescChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setNewBookDesc(e.target.value)
    autoResizeTextarea(e.target)
  }

  useEffect(() => {
    setBooks(getBooks())
  }, [])

  useEffect(() => {
    if (!bookDialogOpen) return
    const previousFocus = bookDialogTrigger.current ?? document.activeElement
    bookDialog.current?.focus({ preventScroll: true })
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [bookDialogOpen])

  useEffect(() => () => {
    const reader = coverReaderRef.current
    coverReaderRef.current = null
    if (reader?.readyState === 1) reader.abort()
  }, [])

  useEffect(() => {
    const updateVirtualListMetrics = () => {
      const mobile = window.innerWidth < 640
      setVirtualListMetrics({
        itemHeight: mobile ? 178 : 132,
        height: Math.max(420, Math.min(mobile ? 620 : 720, Math.round(window.innerHeight * 0.68)))
      })
    }
    updateVirtualListMetrics()
    window.addEventListener('resize', updateVirtualListMetrics)
    return () => window.removeEventListener('resize', updateVirtualListMetrics)
  }, [])

  // 当组件重新显示时，刷新书籍数据（确保显示最新的 bestScore）
  useEffect(() => {
    const refreshBooks = () => {
      setBooks(getBooks())
    }
    
    // 监听窗口焦点，当用户切换回来时刷新
    window.addEventListener('focus', refreshBooks)
    
    return () => {
      window.removeEventListener('focus', refreshBooks)
    }
  }, [])

  const lists = sidebarSlot ? getBookLists() : []
  const selectedList = lists.find(list => list.id === selectedListId)
  const selectedBookIds = selectedList ? new Set(selectedList.bookIds) : null
  const sortedBooks = useMemo(() => {
    const next = [...books]
    switch (sortBy) {
      case 'title':
        return next.sort((a, b) => a.name.localeCompare(b.name, lang === 'zh' ? 'zh-CN' : 'en'))
      case 'score':
        return next.sort((a, b) => (b.bestScore || 0) - (a.bestScore || 0) || (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
      case 'progress':
        return next.sort((a, b) => {
          const progressA = getBookReadingPercentage(a) ?? getBookshelfProgressPercentage(a)
          const progressB = getBookReadingPercentage(b) ?? getBookshelfProgressPercentage(b)
          return progressB - progressA || (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
        })
      case 'updated':
      default:
        return next.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
    }
  }, [books, lang, sortBy])
  const searchTerms = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const filteredBooks = sortedBooks.filter(book => {
    if (activeTab !== 'all' && book.status !== activeTab) return false
    if (selectedBookIds && !selectedBookIds.has(book.id)) return false
    if (selectedCategory && !book.tags?.some(tag => tag.category === selectedCategory)) return false
    if (selectedTag && !book.tags?.some(tag => tag.name === selectedTag)) return false
    if (!searchTerms.length) return true

    const searchableText = [
      book.name,
      book.author || '',
      book.description || '',
      ...(book.tags?.map(tag => `${tag.category} ${tag.name}`) || [])
    ].join(' ').toLowerCase()
    return searchTerms.every(term => searchableText.includes(term))
  })

  // 搜索历史仅在提交或选择结果时记录，避免逐字输入污染历史
  const recordSearchHistory = (value: string) => {
    const trimmed = value.trim()
    if (!trimmed) return
    setSearchHistory(prev => [trimmed, ...prev.filter(item => item !== trimmed)].slice(0, 10))
  }

  const handleSearchChange = (value: string) => {
    setSearchQuery(value)
  }

  const clearSearch = () => {
    setSearchValue('')
    setSearchQuery('')
    setSearchOpen(false)
  }

  useEffect(() => {
    if (!focusSearchRequest) return
    const timer = window.setTimeout(() => {
      searchRef.current?.focus()
      searchRef.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [focusSearchRequest])

  // 获取所有标签和分类
  const allTags = useMemo(() => getAllTags(), [books])
  const allCategories = getAllCategories()

  // AI 生成标签
  const handleGenerateTags = async (bookId: string, bookName: string, author?: string, description?: string) => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后使用 AI 为书籍生成标签。' : 'Sign in to generate AI tags for your books.')
      return
    }
    const settings = getSettings()
    if (!settings.apiKey || !settings.aiDataConsent) {
      onOpenSettings?.()
      return
    }

    setTagGenerationError(null)
    setGeneratingTags(true)
    let tagsGenerated = false
    try {
      const client = await createDeepSeekClient(settings.apiKey)
      const tags = await generateBookTags(
        client,
        bookName,
        author,
        description,
        { task: 'book-tags', bookId }
      )
      tagsGenerated = true
      if (tags.length > 0) {
        updateBook(bookId, { tags })
        await flushPendingStoreWrites()
        setBooks(getBooks())
        
        // 如果正在编辑这本书，同时更新编辑状态
        if (editingBook && editingBook.id === bookId) {
          setEditingTags(tags)
        }
      }
    } catch (error) {
      const persistedBook = await reloadBookFromPersistence(bookId).catch(() => undefined)
      if (persistedBook) {
        setBooks(getBooks())
        if (editingBook?.id === bookId) setEditingTags(persistedBook.tags || [])
      }
      logger.error('生成标签失败:', error)
      const requestMessage = error instanceof Error && error.message === AI_REQUEST_CANCELLED
        ? (lang === 'zh' ? '已取消 AI 标签生成，书籍和原有标签不受影响。' : 'AI tag generation was cancelled. The book and existing tags were kept.')
        : error instanceof Error && error.message === AI_TASK_BUSY
          ? (lang === 'zh' ? '已有 AI 任务正在运行，请等待完成或先取消当前任务。' : 'Another AI task is running. Wait for it to finish or cancel it first.')
          : error instanceof Error && error.message === AI_OUTPUT_INCOMPLETE
            ? (lang === 'zh' ? 'AI 返回的标签不完整，系统已拦截，请稍后重试。' : 'The AI returned incomplete tags. Please try again later.')
            : tokendanceRecoveryMessage(error, lang)
      setTagGenerationError(requestMessage || (tagsGenerated
        ? (lang === 'zh'
            ? 'AI 标签已生成，但未能保存，原标签已恢复。请检查登录和网络后重试。'
            : 'AI tags were generated but could not be saved. The original tags were restored; check sign-in and network.')
        : (lang === 'zh'
            ? '书籍已保存，但 AI 标签生成失败。你可以稍后重试，或在编辑书籍时手动添加标签。'
            : 'The book was saved, but AI tag generation failed. Retry later or add tags manually while editing the book.')))
    } finally {
      setGeneratingTags(false)
    }
  }

  const handleAddBook = async () => {
    if (bookSaveInFlightRef.current || coverReaderRef.current || coverError) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能保存这本书，并在其他设备继续学习。' : 'Sign in to save this book and continue learning on other devices.')
      return
    }
    // P0 新增：输入验证
    const nameValidation = validateBookName(newBookName)
    if (!nameValidation.valid) {
      await showBookFormError(nameValidation.error || (lang === 'zh' ? '书名无效' : 'Invalid book title'))
      return
    }

    const authorValidation = validateAuthorName(newBookAuthor)
    if (!authorValidation.valid) {
      await showBookFormError(authorValidation.error || (lang === 'zh' ? '作者名无效' : 'Invalid author name'))
      return
    }

    const descValidation = validateContent(newBookDesc, 500)
    if (!descValidation.valid) {
      await showBookFormError(descValidation.error || (lang === 'zh' ? '描述过长' : 'The description is too long'))
      return
    }

    // 检测恶意内容
    if (detectMaliciousContent(newBookName) || detectMaliciousContent(newBookAuthor) || detectMaliciousContent(newBookDesc)) {
      await showBookFormError(lang === 'zh' ? '输入包含不安全的内容，请修改后重试。' : 'The input contains unsafe content. Edit it and try again.')
      return
    }

    // 清理输入
    const cleanName = sanitizeTextInput(newBookName, 200)
    const cleanAuthor = newBookAuthor ? sanitizeTextInput(newBookAuthor, 100) : undefined
    const cleanDesc = newBookDesc ? sanitizeTextInput(newBookDesc, 500) : undefined

    let book: Book | undefined
    bookSaveInFlightRef.current = true
    setSavingBook(true)
    try {
      book = addBook(cleanName, cleanAuthor, newBookCover || undefined, cleanDesc)
      await flushPendingStoreWrites()
      setBooks(getBooks())
      resetForm()
      setShowAddModal(false)
    } catch (error) {
      if (book) await reloadBookFromPersistence(book.id).catch(() => undefined)
      logger.error('Book save failed:', error)
      await showBookFormError(lang === 'zh' ? '书籍未能保存，填写内容已保留。请检查登录和网络后重试。' : 'The book could not be saved. Your form content was kept; check sign-in and network, then try again.')
      return
    } finally {
      bookSaveInFlightRef.current = false
      setSavingBook(false)
    }

    // 自动生成标签
    const settings = getSettings()
    if (settings.apiKey && book) {
      handleGenerateTags(book.id, book.name, book.author, book.description)
    }
  }

  const handleUpdateBook = async () => {
    if (!editingBook || bookSaveInFlightRef.current || coverReaderRef.current || coverError) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能编辑并保存书籍。' : 'Sign in to edit and save books.')
      return
    }

    // P0 新增：输入验证
    const nameValidation = validateBookName(newBookName)
    if (!nameValidation.valid) {
      await showBookFormError(nameValidation.error || (lang === 'zh' ? '书名无效' : 'Invalid book title'))
      return
    }

    const authorValidation = validateAuthorName(newBookAuthor)
    if (!authorValidation.valid) {
      await showBookFormError(authorValidation.error || (lang === 'zh' ? '作者名无效' : 'Invalid author name'))
      return
    }

    const descValidation = validateContent(newBookDesc, 500)
    if (!descValidation.valid) {
      await showBookFormError(descValidation.error || (lang === 'zh' ? '描述过长' : 'The description is too long'))
      return
    }

    // 检测恶意内容
    if (detectMaliciousContent(newBookName) || detectMaliciousContent(newBookAuthor) || detectMaliciousContent(newBookDesc)) {
      await showBookFormError(lang === 'zh' ? '输入包含不安全的内容，请修改后重试。' : 'The input contains unsafe content. Edit it and try again.')
      return
    }

    // 清理输入
    const updates: Partial<Book> = {
      name: sanitizeTextInput(newBookName, 200),
      author: newBookAuthor ? sanitizeTextInput(newBookAuthor, 100) : '',
      description: newBookDesc ? sanitizeTextInput(newBookDesc, 500) : '',
      cover: newBookCover,
      tags: editingTags
    }
    bookSaveInFlightRef.current = true
    setSavingBook(true)
    try {
      updateBook(editingBook.id, updates)
      await flushPendingStoreWrites()
      setBooks(getBooks())
      resetForm()
      setEditingBook(null)
    } catch (error) {
      const persistedBooks = await reloadBooksFromPersistence().catch(() => getBooks())
      setBooks(persistedBooks)
      logger.error('Book update failed:', error)
      await showBookFormError(lang === 'zh' ? '修改未能保存，填写内容已保留。请检查登录和网络后重试。' : 'Changes could not be saved. Your form content was kept; check sign-in and network, then try again.')
    } finally {
      bookSaveInFlightRef.current = false
      setSavingBook(false)
    }
  }

  const cancelCoverRead = () => {
    const reader = coverReaderRef.current
    coverReaderRef.current = null
    if (reader?.readyState === 1) reader.abort()
    setReadingCover(false)
    setCoverError(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const resetForm = () => {
    cancelCoverRead()
    setNewBookName('')
    setNewBookAuthor('')
    setNewBookDesc('')
    setNewBookCover('')
    setEditingTags([])
    setNewTagName('')
    setNewTagCategory('')
  }

  const openEditModal = (book: Book, trigger = document.activeElement) => {
    if (bookSaveInFlightRef.current) return
    bookDialogTrigger.current = trigger instanceof HTMLElement ? trigger : null
    cancelCoverRead()
    setShowAddModal(false)
    setEditingBook(book)
    setNewBookName(book.name)
    setNewBookAuthor(book.author || '')
    setNewBookDesc(book.description || '')
    setNewBookCover(book.cover || '')
    setEditingTags(book.tags || [])
    
    // 等待 DOM 更新后调整 textarea 高度
    setTimeout(() => {
      autoResizeTextarea(descTextareaRef.current)
    }, 0)
  }

  const openAddModal = (trigger: HTMLElement) => {
    if (bookSaveInFlightRef.current) return
    bookDialogTrigger.current = trigger
    resetForm()
    setEditingBook(null)
    setShowAddModal(true)
  }

  const closeBookModal = () => {
    if (bookSaveInFlightRef.current) return
    setShowAddModal(false)
    setEditingBook(null)
    resetForm()
  }

  const handleAddTag = () => {
    if (!newTagName.trim() || !newTagCategory.trim()) return
    
    // 如果选择了"其他"，使用自定义分类名
    const finalCategory = newTagCategory === '其他' 
      ? (customCategory.trim() || '其他')
      : newTagCategory
    
    const newTag: BookTag = {
      name: newTagName.trim(),
      category: finalCategory
    }
    
    // 检查是否已存在相同的标签
    const exists = editingTags.some(tag => 
      tag.name === newTag.name && tag.category === newTag.category
    )
    
    if (!exists) {
      setEditingTags([...editingTags, newTag])
    }
    
    setNewTagName('')
    setNewTagCategory('社科')
    setCustomCategory('')
  }

  const handleRemoveTag = (tagToRemove: BookTag) => {
    setEditingTags(editingTags.filter(tag => 
      !(tag.name === tagToRemove.name && tag.category === tagToRemove.category)
    ))
  }

  const showBookFormError = (message: string) => showAppAlert({
    title: lang === 'zh' ? '无法保存书籍' : 'Unable to save book',
    message,
    tone: 'warning'
  })

  const persistBookMutation = async (mutation: () => void) => {
    try {
      mutation()
      await flushPendingStoreWrites()
      setBooks(getBooks())
    } catch (error) {
      const persistedBooks = await reloadBooksFromPersistence().catch(() => getBooks())
      await reloadBookOrganizationFromPersistence().catch(() => undefined)
      setBooks(persistedBooks)
      throw error
    }
  }


  // 全局标签管理函数
  const handleEditGlobalTag = (tag: BookTag) => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能管理标签。' : 'Sign in to manage tags.')
      return
    }
    setEditingGlobalTag(tag)
    setNewGlobalTagName(tag.name)
    setNewGlobalTagCategory(tag.category)
  }

  const handleUpdateGlobalTag = async () => {
    if (!editingGlobalTag || bookMutationInFlightRef.current) return

    const cleanName = sanitizeTextInput(newGlobalTagName, MAX_TAG_LENGTH).trim()
    const cleanCategory = sanitizeTextInput(newGlobalTagCategory, MAX_TAG_LENGTH).trim()
    if (!cleanName || !cleanCategory) return
    if (detectMaliciousContent(cleanName) || detectMaliciousContent(cleanCategory)) {
      setTagGenerationError(lang === 'zh' ? '标签名称或分类包含不安全内容。' : 'The tag name or category contains unsafe content.')
      return
    }

    const oldTag = editingGlobalTag
    const newTag: BookTag = {
      name: cleanName,
      category: cleanCategory
    }

    bookMutationInFlightRef.current = true
    setMutatingBooks(true)
    setTagGenerationError(null)
    try {
      await persistBookMutation(() => {
        books.forEach(book => {
          if (!book.tags?.some(tag => tag.name === oldTag.name && tag.category === oldTag.category)) return
          const deduplicated = new Map<string, BookTag>()
          book.tags.forEach(tag => {
            const nextTag = tag.name === oldTag.name && tag.category === oldTag.category ? newTag : tag
            deduplicated.set(`${nextTag.category}\u0000${nextTag.name}`, nextTag)
          })
          updateBook(book.id, { tags: Array.from(deduplicated.values()) })
        })
      })
      setEditingGlobalTag(null)
      setNewGlobalTagName('')
      setNewGlobalTagCategory('')
    } catch (error) {
      logger.error('Global tag update failed:', error)
      setTagGenerationError(lang === 'zh'
        ? '标签修改未能完整保存，请刷新确认书架状态后重试。'
        : 'The tag change could not be fully saved. Refresh to confirm the bookshelf state before retrying.')
    } finally {
      bookMutationInFlightRef.current = false
      setMutatingBooks(false)
    }
  }

  const handleDeleteGlobalTag = (tag: BookTag) => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能删除标签。' : 'Sign in to delete tags.')
      return
    }
    setTagToDelete(tag)
  }

  const confirmDeleteGlobalTag = async () => {
    if (!tagToDelete || bookMutationInFlightRef.current) return

    const deletingTag = tagToDelete
    bookMutationInFlightRef.current = true
    setMutatingBooks(true)
    setTagGenerationError(null)
    try {
      await persistBookMutation(() => {
        books.forEach(book => {
          if (!book.tags?.some(tag => tag.name === deletingTag.name && tag.category === deletingTag.category)) return
          const newTags = book.tags.filter(tag => !(tag.name === deletingTag.name && tag.category === deletingTag.category))
          updateBook(book.id, { tags: newTags.length > 0 ? newTags : undefined })
        })
      })
      setTagToDelete(null)
    } catch (error) {
      logger.error('Global tag deletion failed:', error)
      setTagGenerationError(lang === 'zh'
        ? '标签删除未能完整保存，请刷新确认书架状态后重试。'
        : 'The tag deletion could not be fully saved. Refresh to confirm the bookshelf state before retrying.')
    } finally {
      bookMutationInFlightRef.current = false
      setMutatingBooks(false)
    }
  }

  // 统计使用某个标签的书籍数量
  const countBooksWithTag = (tag: BookTag): number => {
    return books.filter(book => 
      book.tags?.some(t => t.name === tag.name && t.category === tag.category)
    ).length
  }

  const handleDeleteBook = (book: Book) => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能删除或移入回收站。' : 'Sign in to delete books or move them to the recycle bin.')
      return
    }
    setDeleteConfirmBook(book)
  }

  const confirmDelete = async () => {
    if (deleteConfirmBook && !bookMutationInFlightRef.current) {
      const organizationSnapshot = getBookOrganizationSnapshot(deleteConfirmBook.id)
      // P1 新增：使用撤销/重做管理器
      const action = createDeleteBookAction(
        deleteConfirmBook.id,
        deleteConfirmBook,
        (id) => persistBookMutation(() => deleteBook(id)),
        (book) => persistBookMutation(() => {
          restoreBook(book)
          restoreBookOrganizationSnapshot(book.id, organizationSnapshot)
        })
      )
      bookMutationInFlightRef.current = true
      setMutatingBooks(true)
      let succeeded = false
      try {
        succeeded = await undoRedoManager.execute(action)
      } finally {
        bookMutationInFlightRef.current = false
        setMutatingBooks(false)
      }
      if (succeeded) {
        setDeleteConfirmBook(null)
      } else {
        setTagGenerationError(lang === 'zh'
          ? '书籍删除失败，请刷新确认书架状态后重试。'
          : 'The book could not be deleted. Refresh to confirm the bookshelf state before retrying.')
      }
    }
  }

  const handleSelectBook = (book: Book) => {
    // 批量模式下不打开书籍，只切换选中状态
    if (batchMode) {
      toggleBookSelection(book.id)
      return
    }
    // 不再自动改变状态，只是打开书籍
    // 状态会在用户真正开始学习时改变（开始阶段学习、提交实践等）
    onSelectBook(book)
  }
  
  // 批量管理相关函数
  const toggleBatchMode = () => {
    setBatchMode(!batchMode)
    setSelectedBooks(new Set())
  }
  
  const toggleBookSelection = (bookId: string) => {
    const newSelected = new Set(selectedBooks)
    if (newSelected.has(bookId)) {
      newSelected.delete(bookId)
    } else {
      newSelected.add(bookId)
    }
    setSelectedBooks(newSelected)
  }
  
  const selectAll = () => {
    const allIds = new Set(filteredBooks.map(b => b.id))
    setSelectedBooks(allIds)
  }
  
  const deselectAll = () => {
    setSelectedBooks(new Set())
  }
  
  const handleBatchDelete = () => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能批量管理书籍。' : 'Sign in to manage books in bulk.')
      return
    }
    setShowBatchDeleteConfirm(true)
  }
  
  const confirmBatchDelete = async () => {
    if (bookMutationInFlightRef.current || selectedBooks.size === 0) return
    // P1 新增：使用撤销/重做管理器
    const booksToDelete = books.filter(b => selectedBooks.has(b.id))
    if (booksToDelete.length === 0) return
    const organizationSnapshots = new Map(booksToDelete.map(book => [
      book.id,
      getBookOrganizationSnapshot(book.id)
    ]))
    const action = createBatchDeleteBooksAction(
      booksToDelete.map(b => ({ id: b.id, data: b })),
      (ids) => persistBookMutation(() => ids.forEach(id => deleteBook(id))),
      (restoredBooks) => persistBookMutation(() => {
        restoredBooks.forEach(book => restoreBook(book))
        restoredBooks.forEach(book => {
          const snapshot = organizationSnapshots.get(book.id)
          if (snapshot) restoreBookOrganizationSnapshot(book.id, snapshot)
        })
      })
    )
    bookMutationInFlightRef.current = true
    setMutatingBooks(true)
    let succeeded = false
    try {
      succeeded = await undoRedoManager.execute(action)
    } finally {
      bookMutationInFlightRef.current = false
      setMutatingBooks(false)
    }
    if (succeeded) {
      setSelectedBooks(new Set())
      setShowBatchDeleteConfirm(false)
      setBatchMode(false)
    } else {
      setTagGenerationError(lang === 'zh'
        ? '批量删除失败，请刷新确认书架状态后重试。'
        : 'Batch deletion failed. Refresh to confirm the bookshelf state before retrying.')
    }
  }

  const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || bookSaveInFlightRef.current) return
    cancelCoverRead()
    const reader = new FileReader()
    coverReaderRef.current = reader
    setReadingCover(true)
    const fail = () => {
      if (coverReaderRef.current !== reader) return
      coverReaderRef.current = null
      setReadingCover(false)
      setCoverError(lang === 'zh' ? '封面图片读取失败，请重新选择 PNG、JPEG、GIF、WebP 或 AVIF 图片。' : 'Could not read the cover. Select a PNG, JPEG, GIF, WebP, or AVIF image again.')
    }
    reader.onload = () => {
      if (coverReaderRef.current !== reader) return
      const result = reader.result
      if (typeof result !== 'string' || !result.startsWith('data:image/') || !getSafeImageSrc(result)) {
        fail()
        return
      }
      coverReaderRef.current = null
      setReadingCover(false)
      if (result.length > 5_000_000) {
        setCoverError(lang === 'zh' ? '封面图片过大，请选择较小的图片。' : 'The cover image is too large. Choose a smaller image.')
        return
      }
      setNewBookCover(result)
    }
    reader.onerror = fail
    reader.onabort = fail
    try { reader.readAsDataURL(file) } catch { fail() }
  }

  const getStatusIcon = (status: BookStatus, size = 20, onBadge = false) => {
    switch (status) {
      case 'unread': return <AppIcon name="library" tone={onBadge ? 'inherit' : 'muted'} size={size} />
      case 'reading': return <AppIcon name="bookOpen" tone={onBadge ? 'inherit' : 'amber'} size={size} />
      case 'finished': return <AppIcon name="success" tone={onBadge ? 'inherit' : 'green'} size={size} />
    }
  }

  // 统计数据
  const stats = {
    total: books.length,
    unread: books.filter(b => b.status === 'unread').length,
    reading: books.filter(b => b.status === 'reading').length,
    finished: books.filter(book => book.status === 'finished').length
  }

  // The lightweight cloud bookshelf does not include note or practice records.
  const learningCounts = useMemo(() => {
    if (books.some(book => book._summaryOnly)) return null
    return books.reduce((counts, book) => {
      for (const note of book.noteRecords || []) {
        if (note.quote?.trim()) counts.highlights++
        else if (note.type === 'note') counts.notes++
      }
      counts.practice += book.practiceRecords?.length || 0
      return counts
    }, { highlights: 0, notes: 0, practice: 0 })
  }, [books])

  const tabs: { key: TabFilter; label: string; count: number }[] = [
    { key: 'all', label: lang === 'zh' ? '全部书籍' : 'All books', count: stats.total },
    { key: 'unread', label: t(lang, 'bookshelf.tabs.unread'), count: stats.unread },
    { key: 'reading', label: t(lang, 'bookshelf.tabs.reading'), count: stats.reading },
    { key: 'finished', label: t(lang, 'bookshelf.tabs.finished'), count: stats.finished }
  ]

  const selectShelfStatus = (status: TabFilter) => {
    setSelectedListId(null)
    setActiveTab(status)
  }
  const selectShelfList = (id: string) => {
    setActiveTab('all')
    setSelectedListId(id || null)
  }
  const chooseSidebarFilter = (select: () => void) => {
    select()
    onSidebarSelection?.()
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  const activeReadingBooks = books
    .filter(book => !book.isSample && book.status === 'reading')
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
  const resumeBook =
    activeReadingBooks.find(book => (book.documentContent || book._summaryOnly) && getBookReadingPercentage(book) !== null) ||
    activeReadingBooks[0] ||
    books.find(book => book.isSample)
  const resumeProgress = resumeBook ? getBookReadingPercentage(resumeBook) : null
  const resumeCover = resumeBook ? getSafeImageSrc(resumeBook.cover) : null
  const showShelfOverview = activeTab === 'all' && !selectedList && !selectedCategory && !selectedTag && !searchQuery.trim() && !batchMode
  const matchesQuery = searchOpen && Boolean(searchQuery.trim())
  const visibleHistory = searchOpen && !searchQuery.trim() ? searchHistory.slice(0, 6) : []

  const handleSearchKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-search-option]'))
    const index = options.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'Escape') {
      setSearchOpen(false)
      searchRef.current?.focus()
    } else if (event.key === 'ArrowDown' && options.length) {
      event.preventDefault()
      options[Math.min(index + 1, options.length - 1)]?.focus()
    } else if (event.key === 'ArrowUp' && index >= 0) {
      event.preventDefault()
      if (index === 0) searchRef.current?.focus()
      else options[index - 1]?.focus()
    } else if (event.key === 'Enter' && event.target === searchRef.current) {
      if (searchValue.trim()) recordSearchHistory(searchValue)
      if (matchesQuery && options[0]) {
        event.preventDefault()
        options[0].click()
      } else {
        setSearchOpen(false)
      }
    }
  }

  const searchControl = books.length > 0 ? (
    <div className="mac-shelf-search" onKeyDown={handleSearchKeys} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false)
    }}>
      <AppIcon name="search" size={16} className="mac-search-icon" />
      <input
        ref={searchRef}
        type="search"
        value={searchValue}
        onChange={event => {
          const value = event.target.value
          setSearchValue(value)
          if (!(event.nativeEvent as InputEvent).isComposing) handleSearchChange(value)
          setSearchOpen(true)
        }}
        onCompositionEnd={event => handleSearchChange(event.currentTarget.value)}
        onFocus={() => setSearchOpen(true)}
        placeholder={lang === 'zh' ? '搜索书籍' : 'Search books'}
        className="input-field mac-search-input !text-[16px] sm:!text-sm"
        aria-label={lang === 'zh' ? '搜索书籍' : 'Search books'}
        aria-keyshortcuts="Meta+K Control+K"
      />
      {searchValue ? <button type="button" onClick={() => { clearSearch(); searchRef.current?.focus() }} className="mac-search-clear" aria-label={lang === 'zh' ? '清除搜索' : 'Clear search'}><X size={16} aria-hidden="true" /></button> : <kbd aria-hidden="true">⌘ K</kbd>}
      {searchOpen && (matchesQuery || visibleHistory.length > 0) && (
        <div className="mac-search-popup mac-glass" aria-label={lang === 'zh' ? '书籍搜索建议' : 'Book search suggestions'}>
          {matchesQuery ? filteredBooks.length > 0 ? filteredBooks.slice(0, 7).map(book => (
            <button key={book.id} type="button" data-search-option onClick={() => { recordSearchHistory(searchValue); setSearchOpen(false); handleSelectBook(book) }}>
              <AppIcon name="bookOpen" size={17} /><span className="min-w-0 flex-1 truncate">{book.name}</span>{book.author && <small className="truncate">{book.author}</small>}
            </button>
          )) : <p className="px-3 py-3 text-sm text-[var(--text-secondary)]" role="status">{lang === 'zh' ? '没有匹配的书籍' : 'No matching books'}</p> : visibleHistory.map(term => (
            <button key={term} type="button" data-search-option onClick={() => { setSearchValue(term); handleSearchChange(term); searchRef.current?.focus() }}>
              <AppIcon name="refresh" size={16} /><span className="truncate">{term}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  ) : null

  const importBookControl = (
    <button
      type="button"
      data-testid="import-ebook-button"
      onClick={() => {
        setDroppedUploadFile(null)
        setShowDocumentUpload(true)
      }}
      className="btn-secondary mac-shelf-add"
      aria-label={lang === 'zh' ? '导入电子书' : 'Import e-book'}
      data-tip={lang === 'zh' ? '导入 EPUB / MOBI / PDF / TXT / MD' : 'Import EPUB / MOBI / PDF / TXT / MD'}
    >
      <AppIcon name="upload" size={17} /><span>{lang === 'zh' ? '导入电子书' : 'Import e-book'}</span>
    </button>
  )

  const addBookControl = (
    <button ref={addBookButton} type="button" data-testid="add-book-button" onClick={event => openAddModal(event.currentTarget)} className={dockSlot ? undefined : 'btn-primary mac-shelf-add'} aria-label={t(lang, 'bookshelf.addBook')} data-tip={t(lang, 'bookshelf.addBook')}>
      <AppIcon name="plus" size={17} /><span>{dockSlot ? (lang === 'zh' ? '添加' : 'Add') : t(lang, 'bookshelf.addBook')}</span>
    </button>
  )

  const reviewCandidates = books.filter(book => !book.isSample && book.status !== 'unread' && (book.currentPhase < LEARNING_PHASES.length || book.bestScore < 80 || book.qaPracticeRecords?.some(record => record.questions.some(question => question.score !== undefined && question.score < 70))))
  const priorityReviewBook = reviewCandidates.sort((a, b) => scoreReviewPriority(b) - scoreReviewPriority(a) || b.updatedAt - a.updatedAt)[0]
  // Keep the review workbench useful for real personal books without alarming new users with the sample book.
  const reviewBook = priorityReviewBook || books.filter(book => !book.isSample && book.status !== 'unread')
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))[0]

  const reviewTarget = reviewBook?.qaPracticeRecords
    ?.flatMap(record => record.questions.map((question, index) => ({ question, recordId: record.id, index })))
    .find(({ question }) => question.score !== undefined && question.score < 70)
  const reviewPrompt = reviewTarget?.question.question

  const startReview = () => {
    if (!reviewBook) return
    if (!reviewTarget || reviewBook.isSample) {
      onSelectBook(reviewBook)
      return
    }
    setQuickPractice({
      book: reviewBook,
      selection: {
        text: reviewTarget.question.question,
        source: createSelectionSource(
          { kind: 'question', bookId: reviewBook.id, recordId: reviewTarget.recordId, questionIndex: reviewTarget.index },
          `${reviewBook.name} · ${reviewTarget.question.personaName}`,
          reviewTarget.question.question
        )
      }
    })
  }

  const getNextLearningStep = (book: Book) => {
    if (reviewPrompt && book.id === reviewBook?.id) return lang === 'zh' ? '重新回答一道薄弱追问' : 'Retry one weak question'
    if (book.currentPhase < LEARNING_PHASES.length) return lang === 'zh' ? `完成第 ${book.currentPhase + 1} 阶段` : `Complete phase ${book.currentPhase + 1}`
    return lang === 'zh' ? '复述一次核心观点' : 'Retell one core idea'
  }

  const renderBookListRow = (book: Book, virtualized = false) => {
    const readingPercentage = getBookReadingPercentage(book)
    return (
    <MobileSwipeCard
      key={book.id}
      disabled={batchMode}
      leftAction={{
        icon: 'bookOpen',
        label: lang === 'zh' ? '打开' : 'Open',
        color: 'bg-emerald-600',
        onAction: () => handleSelectBook(book)
      }}
      rightAction={{
        icon: 'edit',
        label: lang === 'zh' ? '编辑' : 'Edit',
        color: 'bg-amber-600',
        onAction: () => openEditModal(book)
      }}
      className={virtualized ? 'h-[170px] pb-2 sm:h-[124px]' : ''}
    >
      <div className={`card card-hover relative flex flex-col gap-2 p-3 pr-28 sm:flex-row sm:items-center sm:gap-3 sm:pr-32 ${virtualized ? 'h-full overflow-hidden' : ''}`}>
        {batchMode && (
          <div className="flex items-center">
            <input
              type="checkbox"
              checked={selectedBooks.has(book.id)}
              onChange={() => toggleBookSelection(book.id)}
              className="h-5 w-5 cursor-pointer accent-[var(--accent)]"
              onClick={event => event.stopPropagation()}
            />
          </div>
        )}

        <div className="flex min-w-0 flex-1 gap-3">
          <button
            type="button"
            className="relative h-20 w-14 flex-shrink-0 overflow-hidden rounded-md bg-[var(--bg-secondary)]"
            onClick={() => handleSelectBook(book)}
            aria-label={lang === 'zh' ? `打开《${book.name}》` : `Open ${book.name}`}
          >
            {getSafeImageSrc(book.cover) ? (
              <img src={getSafeImageSrc(book.cover)!} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center">{getStatusIcon(book.status, 24)}</span>
            )}
            {book.isSample && (
              <span
                className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full border-2 border-white/90 bg-[var(--accent)] px-0.5 text-[9px] font-bold leading-none text-[var(--mac-on-accent)] shadow-md"
                aria-label={lang === 'zh' ? '示例书籍' : 'Sample book'}
              >
                {lang === 'zh' ? '示例' : 'Sample'}
              </span>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="min-w-0 max-w-full truncate text-base font-semibold">{book.name}</h3>
              {book.author && <span className="min-w-0 truncate text-xs text-[var(--text-secondary)]">· {book.author}</span>}
              <span className={`inline-flex flex-shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold ${
                book.status === 'unread'
                  ? 'border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                  : book.status === 'reading'
                    ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                    : 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
              }`}>
                {getStatusIcon(book.status, 13, true)}
                {t(lang, `bookshelf.status.${book.status}`)}
              </span>
              {book.bestScore > 0 && (
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold ${
                  book.bestScore >= 60
                    ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                    : 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                }`} data-tip={lang === 'zh' ? '费曼实践最高分' : 'Best Feynman practice score'}>
                  <AppIcon name="target" size={13} />
                  {lang === 'zh' ? `费曼 ${book.bestScore} 分` : `Feynman ${book.bestScore}`}
                </span>
              )}
              {readingPercentage !== null && (
                <span
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--accent)]/10 px-1.5 py-0.5 text-xs font-semibold text-[var(--accent)]"
                  data-tip={lang === 'zh' ? '原文阅读进度' : 'Source reading progress'}
                >
                  <AppIcon name="bookOpen" size={13} />
                  {lang === 'zh' ? `已读 ${readingPercentage}%` : `${readingPercentage}% read`}
                </span>
              )}
              <span
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--bg-secondary)] px-1.5 py-0.5 text-xs text-[var(--text-secondary)]"
                aria-label={lang === 'zh'
                  ? `费曼阶段进度 ${book.currentPhase}/${LEARNING_PHASES.length}`
                  : `Learning phase progress ${book.currentPhase}/${LEARNING_PHASES.length}`}
                data-tip={lang === 'zh' ? '已完成的学习阶段（与阅读进度无关）' : 'Completed learning phases (separate from reading progress)'}
              >
                <span>{book.currentPhase}/{LEARNING_PHASES.length}</span>
                <span className="flex items-center gap-0.5" aria-hidden="true">
                  {LEARNING_PHASES.map((_, index) => (
                    <span
                      key={index}
                      className={`h-1.5 w-2.5 rounded-sm ${index < book.currentPhase ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'}`}
                    />
                  ))}
                </span>
              </span>
            </div>

            {book.description && <p className="mt-1 hidden truncate text-xs text-[var(--text-secondary)] sm:block">{book.description}</p>}

            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1 overflow-hidden">
                {book.tags?.length ? (
                  <>
                    {book.tags.map(tag => (
                      <span key={`${tag.category}:${tag.name}`} className="shrink-0 rounded bg-[var(--accent)]/10 px-1.5 py-0.5 text-xs text-[var(--accent)]">
                        {tag.name}
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleGenerateTags(book.id, book.name, book.author, book.description)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--accent)]"
                      disabled={generatingTags}
                      data-tip={t(lang, 'bookshelf.tags.regenerate')}
                      aria-label={t(lang, 'bookshelf.tags.regenerate')}
                    >
                      <AppIcon name="refresh" size={13} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleGenerateTags(book.id, book.name, book.author, book.description)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-xs text-[var(--accent)] hover:bg-[var(--accent)]/10"
                    disabled={generatingTags}
                  >
                    <AppIcon name="tag" size={13} />
                    {generatingTags ? t(lang, 'bookshelf.tags.generating') : (lang === 'zh' ? '生成标签' : 'Generate tags')}
                  </button>
                )}
            </div>
          </div>
        </div>

        {!batchMode && (
          <div className="absolute right-3 top-3 flex items-center gap-1">
            <button type="button" onClick={() => handleSelectBook(book)} className="icon-button mac-book-list-action text-[var(--accent)]" aria-label={lang === 'zh' ? '阅读' : 'Read'} data-tip={lang === 'zh' ? '阅读' : 'Read'}>
              <AppIcon name="bookOpen" size={15} />
            </button>
            <button type="button" onClick={event => openEditModal(book, event.currentTarget)} className="icon-button mac-book-list-action text-[var(--status-warning-fg)]" aria-label={lang === 'zh' ? '编辑' : 'Edit'} data-tip={lang === 'zh' ? '编辑' : 'Edit'}>
              <AppIcon name="edit" size={15} />
            </button>
            <button type="button" onClick={() => handleDeleteBook(book)} className="icon-button mac-book-list-action text-[var(--status-danger-fg)]" aria-label={lang === 'zh' ? '删除' : 'Delete'} data-tip={lang === 'zh' ? '删除' : 'Delete'}>
              <AppIcon name="trash" size={15} />
            </button>
          </div>
        )}

      </div>
    </MobileSwipeCard>
    )
  }

  return (
    <div
      className="bookshelf-page relative mx-auto max-w-7xl"
      onDragEnter={event => {
        if (!event.dataTransfer?.types?.includes('Files')) return
        event.preventDefault()
        dragDepthRef.current += 1
        setIsShelfDragging(true)
      }}
      onDragOver={event => {
        if (!event.dataTransfer?.types?.includes('Files')) return
        event.preventDefault()
      }}
      onDragLeave={event => {
        if (!event.dataTransfer?.types?.includes('Files')) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setIsShelfDragging(false)
      }}
      onDrop={event => {
        if (!event.dataTransfer?.files?.length) return
        event.preventDefault()
        dragDepthRef.current = 0
        setIsShelfDragging(false)
        const file = event.dataTransfer.files[0]
        if (file) {
          setDroppedUploadFile(file)
          setShowDocumentUpload(true)
        }
      }}
    >
      {isShelfDragging && (
        <div
          role="status"
          className="pointer-events-none fixed inset-4 z-50 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--mac-surface)] p-6 text-center shadow-2xl"
        >
          <AppIcon name="upload" tone="blue" size={40} className="mb-3" />
          <p className="text-lg font-semibold text-[var(--text-primary)]">
            {lang === 'zh' ? '松开鼠标以导入电子书' : 'Drop to import e-book'}
          </p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            EPUB / MOBI / PDF / TXT / MD
          </p>
        </div>
      )}
      {tagGenerationError && (
        <div role="alert" className="mb-4 flex items-start gap-3 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-sm text-[var(--status-warning-fg)]">
          <AlertCircle size={19} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="flex-1">{tagGenerationError}</span>
          <button
            type="button"
            onClick={() => setTagGenerationError(null)}
            className="shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            aria-label={lang === 'zh' ? '关闭提示' : 'Dismiss message'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      )}

      {sidebarSlot && createPortal(
        <>
          <h2 className="mac-sidebar-label">{lang === 'zh' ? '书库' : 'Library'}</h2>
          {tabs.map(tab => (
            <button key={tab.key} type="button" className="mac-side-item" aria-pressed={!selectedList && activeTab === tab.key} onClick={() => chooseSidebarFilter(() => selectShelfStatus(tab.key))}>
              {tab.key === 'all' ? <AppIcon name="library" size={17} /> : getStatusIcon(tab.key, 17, true)}<span>{tab.label}</span><small>{tab.count}</small>
            </button>
          ))}
          <h2 className="mac-sidebar-label">{lang === 'zh' ? '书单' : 'Reading lists'}</h2>
          {lists.map(list => (
            <button key={list.id} type="button" className="mac-side-item" title={list.name} aria-pressed={selectedList?.id === list.id} onClick={() => chooseSidebarFilter(() => selectShelfList(list.id))}>
              <AppIcon name="folder" size={17} /><span>{list.name}</span><small>{list.bookIds.length}</small>
            </button>
          ))}
          <button type="button" className="mac-side-item" onClick={() => { onSidebarSelection?.(); setShowBookLists(true) }}><AppIcon name="settings" size={17} /><span>{lang === 'zh' ? '管理书单' : 'Manage reading lists'}</span></button>
        </>, sidebarSlot
      )}
      {toolbarSlot && createPortal(<div className="mac-shelf-header-controls">{searchControl}{!dockSlot && importBookControl}{!dockSlot && addBookControl}</div>, toolbarSlot)}
      {dockSlot && createPortal(
        <>
          {books.length > 0 && <button type="button" onClick={() => searchRef.current?.focus()}><AppIcon name="search" size={17} /><span>{lang === 'zh' ? '搜索' : 'Search'}</span></button>}
          {addBookControl}
        </>, dockSlot
      )}
      <header className="mac-shelf-heading">
        <div className="min-w-0">
          <h1>{t(lang, 'bookshelf.title')}</h1>
          <p>{lang === 'zh' ? `${stats.total} 本书 · ${stats.reading} 本在读` : `${stats.total} books · ${stats.reading} reading`}</p>
        </div>
        {books.length > 0 && (
          <button type="button" onClick={() => setShowCharts(open => !open)} aria-expanded={showCharts} className="mac-shelf-analytics btn-secondary text-xs">
            <ChartNoAxesCombined size={15} aria-hidden="true" />
            {lang === 'zh' ? '书架分析' : 'Analytics'}
            {showCharts ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          </button>
        )}
      </header>

      {showShelfOverview && (resumeBook || reviewBook) && (
      <div className="mac-shelf-overview !grid-cols-1 lg:!grid-cols-[minmax(0,1fr)_300px]">
        {resumeBook && (
          <section className="mac-shelf-feature" aria-labelledby="shelf-resume-title">
            <div className="mac-shelf-feature-copy">
              <p className="mac-shelf-feature-label"><AppIcon name="bookOpen" size={17} />{resumeBook.isSample ? (lang === 'zh' ? '示例书籍' : 'Sample book') : (lang === 'zh' ? '上次阅读' : 'Last read')}</p>
              <h2 id="shelf-resume-title">{resumeBook.name}</h2>
              {resumeBook.author && <p>{resumeBook.author}</p>}
              <div className="mac-shelf-feature-actions">
                <button type="button" className="mac-shelf-resume" onClick={() => onSelectBook(resumeBook, resumeProgress === null ? undefined : 'reader')}>
                  {resumeProgress === null ? (lang === 'zh' ? '打开学习示例' : 'Explore the sample') : (lang === 'zh' ? '继续阅读原文' : 'Keep reading')}<AppIcon name="arrowRight" size={17} />
                </button>
                {resumeProgress !== null && <span>{lang === 'zh' ? `已读 ${resumeProgress}%` : `${resumeProgress}% read`}</span>}
              </div>
            </div>
            {resumeCover && <img className="mac-shelf-feature-cover" src={resumeCover} alt="" referrerPolicy="no-referrer" />}
          </section>
        )}
        <div className="mac-shelf-summary">
          <section className="mac-surface mac-shelf-statistics" aria-labelledby="shelf-statistics-title">
            <h2 id="shelf-statistics-title">{lang === 'zh' ? '学习概览' : 'Learning overview'}</h2>
            <dl>
              {learningCounts ? (
                <>
                  <div><dt>{lang === 'zh' ? '划线' : 'Highlights'}</dt><dd>{learningCounts.highlights}</dd></div>
                  <div><dt>{lang === 'zh' ? '笔记' : 'Notes'}</dt><dd>{learningCounts.notes}</dd></div>
                  <div><dt>{lang === 'zh' ? '费曼实践' : 'Practice'}</dt><dd>{learningCounts.practice}</dd></div>
                </>
              ) : (
                <>
                  <div><dt>{lang === 'zh' ? '未读' : 'Unread'}</dt><dd>{stats.unread}</dd></div>
                  <div><dt>{lang === 'zh' ? '在读' : 'Reading'}</dt><dd>{stats.reading}</dd></div>
                  <div><dt>{lang === 'zh' ? '已读' : 'Finished'}</dt><dd>{stats.finished}</dd></div>
                </>
              )}
            </dl>
          </section>
        {reviewBook && (
          <section className="bookshelf-review min-w-0 rounded-xl border px-3 py-2" aria-labelledby="today-review-title">
            <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2">
              <button type="button" onClick={() => onSelectBook(reviewBook)} className="bookshelf-review-cover relative flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md shadow-sm" aria-label={lang === 'zh' ? `打开《${reviewBook.name}》` : `Open ${reviewBook.name}`}>
                {getSafeImageSrc(reviewBook.cover) ? <img src={getSafeImageSrc(reviewBook.cover)!} alt="" className="h-full w-full object-cover" /> : <AppIcon name="bookOpen" size={20} aria-hidden="true" />}
              </button>
              <div className="min-w-0 flex-1">
                <div className="bookshelf-review-label flex items-center gap-1.5 text-xs font-semibold">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
                  <span className="truncate">{lang === 'zh' ? '今天该复习了 · 费曼复习提醒' : 'Time to review · Feynman review'}</span>
                </div>
                <h2 id="today-review-title" className="truncate text-sm font-semibold leading-5 text-[var(--text-primary)]">{reviewPrompt || (lang === 'zh' ? `继续《${reviewBook.name}》的理解练习` : `Continue learning ${reviewBook.name}`)}</h2>
                <p className="truncate text-xs leading-5 text-[var(--text-secondary)]">{lang === 'zh' ? `${reviewBook.name} · ${getNextLearningStep(reviewBook)} · 5 分钟` : `${reviewBook.name} · ${getNextLearningStep(reviewBook)} · 5 min`}</p>
              </div>
              <div className="col-span-2 flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={startReview} className="btn-primary min-h-11 shrink-0 whitespace-nowrap px-2.5 text-xs"><AppIcon name="arrowRight" size={15} aria-hidden="true" /><span>{reviewBook.isSample ? (lang === 'zh' ? '查看示例' : 'Explore') : (lang === 'zh' ? '开始复习' : 'Review')}</span></button>
                <button type="button" onClick={() => openAssistantWithPrompt(lang === 'zh' ? `请根据《${reviewBook.name}》的学习记录，为我安排今天的费曼复习：先指出最值得复述的记录，再给出 5 分钟练习步骤。` : `Based on my learning history for ${reviewBook.name}, plan today's Feynman review: choose the best item to explain again and give me a five-minute practice plan.`)} className="btn-secondary min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs" aria-label={lang === 'zh' ? '让费曼小助手安排复习' : 'Ask Feynman Assistant'} data-tip={lang === 'zh' ? '让费曼小助手安排复习' : 'Ask Feynman Assistant'}><AppIcon name="sparkles" size={15} /><span>{lang === 'zh' ? '小助手安排' : 'Ask Assistant'}</span></button>
              </div>
            </div>
          </section>
        )}
        </div>
      </div>
      )}

      {showCharts && books.length > 0 && <div className="mb-5"><LibraryAnalytics books={books} lang={lang} /></div>}

      <div className="bookshelf-toolbar">
        {!toolbarSlot && <div className="mac-shelf-header-controls">{searchControl}{!dockSlot && importBookControl}{!dockSlot && addBookControl}</div>}
        <div className="mac-shelf-inline-filters" data-sidebar={Boolean(sidebarSlot)}>
          {tabs.map(tab => (
            <button key={tab.key} type="button" onClick={() => selectShelfStatus(tab.key)} aria-pressed={!selectedList && activeTab === tab.key} className="mac-shelf-filter">
              {tab.label}<span>{tab.count}</span>
            </button>
          ))}
          {lists.length > 0 && <select className="mac-shelf-filter" aria-label={lang === 'zh' ? '按书单筛选' : 'Filter by reading list'} value={selectedList?.id || ''} onChange={event => selectShelfList(event.target.value)}>
            <option value="">{lang === 'zh' ? '所有书单' : 'All lists'}</option>
            {lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
          </select>}
        </div>
        <div className="mac-shelf-section-heading">
          <h2>{selectedList?.name || tabs.find(tab => tab.key === activeTab)?.label}</h2>
          <div className="mac-shelf-actions">
            {books.length > 1 && (
              <select
                value={sortBy}
                onChange={event => setSortBy(event.target.value as SortOption)}
                aria-label={lang === 'zh' ? '排序方式' : 'Sort books'}
                className="mac-shelf-filter min-h-11 text-xs"
              >
                <option value="updated">{lang === 'zh' ? '最近更新' : 'Recently updated'}</option>
                <option value="title">{lang === 'zh' ? '标题' : 'Title'}</option>
                <option value="score">{lang === 'zh' ? '评分' : 'Score'}</option>
                <option value="progress">{lang === 'zh' ? '进度' : 'Progress'}</option>
              </select>
            )}
            <button type="button" onClick={() => setShowHighlightImport(true)} className="btn-secondary mac-shelf-action" aria-label={lang === 'zh' ? '导入笔记' : 'Import notes'} data-tip={lang === 'zh' ? '导入笔记（微信读书、Kindle、Readwise 等平台）' : 'Import notes from WeChat Reading, Kindle, Readwise and more'}>
              <AppIcon name="note" size={17} /><span>{lang === 'zh' ? '导入笔记' : 'Import notes'}</span>
            </button>
            <button type="button" onClick={() => setShowBookLists(true)} className="btn-secondary mac-shelf-action" aria-label={lang === 'zh' ? '书单' : 'Lists'} data-tip={lang === 'zh' ? '书单' : 'Lists'}>
              <AppIcon name="bookMarked" size={17} /><span>{lang === 'zh' ? '书单' : 'Lists'}</span>
            </button>
            {books.length > 0 && (
              <button type="button" onClick={toggleBatchMode} className={`${batchMode ? 'btn-primary' : 'btn-secondary'} mac-shelf-action`}
                aria-label={lang === 'zh' ? (batchMode ? '退出批量管理' : '批量管理') : (batchMode ? 'Exit batch mode' : 'Batch manage')}
                data-tip={lang === 'zh' ? (batchMode ? '退出批量' : '批量管理') : (batchMode ? 'Exit batch' : 'Batch')}
                aria-pressed={batchMode}>
                <AppIcon name={batchMode ? 'check' : 'clipboard'} size={17} /><span>{lang === 'zh' ? (batchMode ? '退出批量' : '批量管理') : (batchMode ? 'Exit batch' : 'Batch')}</span>
              </button>
            )}
        {allTags.length > 0 && (
          <button
            onClick={() => setShowTagFilter(!showTagFilter)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs transition-colors ${showTagFilter || selectedCategory || selectedTag ? 'bg-[var(--accent)]/10 text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]'}`}
          >
            <Tag size={15} aria-hidden="true" />
            {t(lang, 'bookshelf.tags.title')}
            {(selectedCategory || selectedTag) && <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-label={lang === 'zh' ? '筛选已启用' : 'Filter active'} />}
          </button>
        )}
        <div className="mac-shelf-view-switch" data-mode={viewMode} role="group" aria-label={lang === 'zh' ? '书架布局' : 'Shelf layout'}>
          <button
            onClick={() => setViewMode('grid')}
            type="button" aria-pressed={viewMode === 'grid'}
            aria-label={lang === 'zh' ? '网格视图' : 'Grid view'}
            data-tip={lang === 'zh' ? '网格视图' : 'Grid view'}
          >
            <LayoutGrid size={18} aria-hidden="true" />
          </button>
          <button
            onClick={() => setViewMode('list')}
            type="button" aria-pressed={viewMode === 'list'}
            aria-label={lang === 'zh' ? '列表视图' : 'List view'}
            data-tip={lang === 'zh' ? '列表视图' : 'List view'}
          >
            <List size={18} aria-hidden="true" />
          </button>
        </div>

          </div>
        </div>
      </div>

      {/* 批量操作工具栏 */}
      {batchMode && (
        <div className="card p-4 mb-4 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-sm text-[var(--text-secondary)]">
                {lang === 'zh' ? `已选择 ${selectedBooks.size} 本书` : `${selectedBooks.size} selected`}
              </span>
              <button onClick={selectAll} className="text-sm text-[var(--accent)] hover:underline">
                {lang === 'zh' ? '全选' : 'Select All'}
              </button>
              <button onClick={deselectAll} className="text-sm text-[var(--accent)] hover:underline">
                {lang === 'zh' ? '取消全选' : 'Deselect All'}
              </button>
            </div>
            
            {selectedBooks.size > 0 && (
              <div className="flex gap-2">
                <button 
                  onClick={handleBatchDelete}
                  className="btn-secondary text-sm py-2 text-[var(--status-danger-fg)] border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] hover:opacity-90"
                >
                  <AppIcon name="trash" size={15} />{lang === 'zh' ? '批量删除' : 'Delete'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {allTags.length > 0 && (
        <div className="mb-3">
          {showTagFilter && (
            <div className="animate-fade-in rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">{lang === 'zh' ? '筛选书架' : 'Filter shelf'}</span>
                <button onClick={() => setShowTagManagement(true)} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--accent)]"><AppIcon name="settings" tone="muted" size={15} />{lang === 'zh' ? '管理标签' : 'Manage tags'}</button>
              </div>
              {/* 分类筛选 */}
              <div className="mb-3">
                <div className="text-xs text-[var(--text-secondary)] mb-2">{t(lang, 'bookshelf.tags.category')}</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => { setSelectedCategory(null); setSelectedTag(null) }}
                    className={`px-3 py-1 rounded-full text-sm transition-colors ${
                      !selectedCategory 
                        ? 'bg-[var(--accent)] text-[var(--mac-on-accent)]' 
                        : 'bg-[var(--bg-secondary)] hover:bg-[var(--accent)]/20'
                    }`}
                  >
                    {t(lang, 'bookshelf.tags.all')}
                  </button>
                  {allCategories.map(category => (
                    <button
                      key={category}
                      onClick={() => { setSelectedCategory(category); setSelectedTag(null) }}
                      className={`px-3 py-1 rounded-full text-sm transition-colors ${
                        selectedCategory === category 
                          ? 'bg-[var(--accent)] text-[var(--mac-on-accent)]' 
                          : 'bg-[var(--bg-secondary)] hover:bg-[var(--accent)]/20'
                      }`}
                    >
                      {category}
                    </button>
                  ))}
                </div>
              </div>
              
              {/* 具体标签筛选 */}
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]"><AppIcon name="tag" tone="violet" size={14} />{lang === 'zh' ? '标签' : 'Tags'}</div>
                <div className="flex flex-wrap gap-2">
                  {(selectedCategory 
                    ? allTags.filter(tag => tag.category === selectedCategory)
                    : allTags
                  ).map(tag => (
                    <button
                      key={`${tag.category}:${tag.name}`}
                      onClick={() => setSelectedTag(selectedTag === tag.name ? null : tag.name)}
                      className={`px-3 py-1 rounded-full text-sm transition-colors ${
                        selectedTag === tag.name 
                          ? 'bg-[var(--accent)] text-[var(--mac-on-accent)]' 
                          : 'bg-[var(--bg-secondary)] hover:bg-[var(--accent)]/20'
                      }`}
                    >
                      {tag.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Book List */}
      {filteredBooks.length === 0 ? (
        <div className="card text-center py-16">
          <AppIcon name="library" tone="blue" size={56} className="mx-auto mb-4" />
          <p className="text-[var(--text-secondary)] text-lg">{books.length ? (lang === 'zh' ? '没有符合当前筛选的书籍' : 'No books match the current filters') : t(lang, 'bookshelf.empty')}</p>
          {books.length > 0 ? (
            <button type="button" className="btn-secondary mt-4" onClick={() => { clearSearch(); selectShelfStatus('all'); setSelectedTag(null); setSelectedCategory(null) }}>{lang === 'zh' ? '清除筛选' : 'Clear filters'}</button>
          ) : (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button type="button" onClick={() => { setDroppedUploadFile(null); setShowDocumentUpload(true) }} className="btn-secondary"><AppIcon name="upload" size={17} />{lang === 'zh' ? '导入电子书' : 'Import e-book'}</button>
              <button type="button" onClick={event => openAddModal(event.currentTarget)} className="btn-primary"><AppIcon name="plus" size={17} />{t(lang, 'bookshelf.addBook')}</button>
            </div>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        // Grid View
        <div className="bookshelf-room">
          {filteredBooks.map(book => (
            <div key={book.id} className="bookshelf-grid-item">
            <MobileSwipeCard
              disabled={batchMode}
              leftAction={{
                icon: 'bookOpen',
                label: lang === 'zh' ? '打开' : 'Open',
                color: 'bg-emerald-600',
                onAction: () => handleSelectBook(book)
              }}
              rightAction={{
                icon: 'edit',
                label: lang === 'zh' ? '编辑' : 'Edit',
                color: 'bg-amber-600',
                onAction: () => openEditModal(book)
              }}
              className="h-full"
            >
            <div className="bookshelf-book group relative h-full">
              {/* 批量选择复选框 */}
              {batchMode && (
                <div className="absolute top-2 left-2 z-10">
                  <input
                    type="checkbox"
                    checked={selectedBooks.has(book.id)}
                    onChange={() => toggleBookSelection(book.id)}
                    className="w-5 h-5 cursor-pointer accent-[var(--accent)]"
                    onClick={(e) => e.stopPropagation()}
                  />
                </div>
              )}
              
              {/* Cover */}
              <div
                className="bookshelf-book-cover relative aspect-[3/4] bg-[var(--bg-secondary)]"
              >
                {getSafeImageSrc(book.cover) ? (
                  <img src={getSafeImageSrc(book.cover)!} alt={book.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-4">
                    <span className="mb-2">{getStatusIcon(book.status, 30)}</span>
                    <span className="text-sm text-center text-[var(--text-secondary)] line-clamp-2">{book.name}</span>
                  </div>
                )}

                <button type="button" className="mac-open-cover" onClick={() => handleSelectBook(book)} aria-label={lang === 'zh' ? `打开《${book.name}》` : `Open ${book.name}`} aria-pressed={batchMode ? selectedBooks.has(book.id) : undefined} />
                <div className={`pointer-events-none absolute ${batchMode ? 'left-8' : 'left-1.5'} top-1.5 z-10 inline-flex items-center gap-1 rounded-md border bg-[var(--mac-surface)] px-1.5 py-1 text-[10px] font-semibold shadow-sm sm:text-xs ${
                  book.status === 'unread'
                    ? 'border-[var(--border)] text-[var(--text-secondary)]'
                    : book.status === 'reading'
                      ? 'border-[var(--status-warning-border)] text-[var(--status-warning-fg)]'
                      : 'border-[var(--status-success-border)] text-[var(--status-success-fg)]'
                }`}>
                  {getStatusIcon(book.status, 12, true)}
                  {t(lang, `bookshelf.status.${book.status}`)}
                </div>

                {book.isSample && (
                  <div
                    className="mac-sample-badge"
                    aria-label={lang === 'zh' ? '示例书籍' : 'Sample book'}
                  >
                    {lang === 'zh' ? '示例' : 'Sample'}
                  </div>
                )}

                {book.bestScore > 0 && (
                  <div className={`mac-book-score pointer-events-none absolute bottom-1.5 right-1.5 z-10 inline-flex items-center gap-1 rounded-md border bg-[var(--mac-surface)] px-2 py-1 text-xs font-semibold shadow-sm ${
                    book.bestScore >= 60
                      ? 'border-[var(--status-success-border)] text-[var(--status-success-fg)]'
                      : 'border-[var(--status-warning-border)] text-[var(--status-warning-fg)]'
                  }`}>
                    <AppIcon name="target" size={13} />
                    {book.bestScore}{lang === 'zh' ? '分' : ''}
                  </div>
                )}

                {/* Hover Actions - 右上角小图标 */}
                {!batchMode && (
                  <div className={`mac-book-actions ${book.isSample ? 'mac-book-actions-sample' : ''}`}>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleSelectBook(book) }}
                      type="button"
                      className="mac-book-action mac-book-action-open"
                      aria-label={lang === 'zh' ? '阅读' : 'Read'}
                      data-tip={lang === 'zh' ? '阅读' : 'Read'}
                    >
                      <AppIcon name="bookOpen" size={16} />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); openEditModal(book, e.currentTarget) }}
                      type="button"
                      className="mac-book-action"
                      aria-label={lang === 'zh' ? '编辑' : 'Edit'}
                      data-tip={lang === 'zh' ? '编辑' : 'Edit'}
                    >
                      <AppIcon name="edit" size={16} />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteBook(book) }}
                      type="button"
                      className="mac-book-action mac-book-action-delete"
                      aria-label={lang === 'zh' ? '删除' : 'Delete'}
                      data-tip={lang === 'zh' ? '删除' : 'Delete'}
                    >
                      <AppIcon name="trash" size={16} />
                    </button>
                  </div>
                )}

              </div>

              {/* Info */}
              <div className="bookshelf-book-info">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold">{book.name}</h3>
                </div>
                {book.author && <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">{book.author}</p>}
                {(() => {
                  const readingPercentage = getBookReadingPercentage(book)
                  if (readingPercentage === null) return null
                  return (
                    <div
                      className="mt-1.5 flex items-center gap-1.5"
                      data-tip={lang === 'zh' ? `原文阅读进度 ${readingPercentage}%` : `${readingPercentage}% of the source read`}
                    >
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--border)]">
                        <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${readingPercentage}%` }} />
                      </span>
                      <span className="shrink-0 text-[10px] text-[var(--text-secondary)]">
                        {lang === 'zh' ? `已读 ${readingPercentage}%` : `${readingPercentage}%`}
                      </span>
                    </div>
                  )
                })()}
              </div>
            </div>
            </MobileSwipeCard>
            </div>
          ))}
        </div>
      ) : (
        // List View
        filteredBooks.length > 30 ? (
          <VirtualList
            key={`${activeTab}-${selectedCategory || ''}-${selectedTag || ''}-${searchQuery}`}
            items={filteredBooks}
            itemHeight={virtualListMetrics.itemHeight}
            height={virtualListMetrics.height}
            overscan={4}
            getItemKey={book => book.id}
            renderItem={book => renderBookListRow(book, true)}
            testId="bookshelf-virtual-list"
            className="pr-1"
          />
        ) : (
          <div className="space-y-3">
            {filteredBooks.map(book => renderBookListRow(book))}
          </div>
        )
      )}

      {/* Book Lists Modal */}
      {showBookLists && (
        <ShelfDialog
          onClose={() => setShowBookLists(false)}
          className="modal-content product-dialog product-dialog-wide max-h-[calc(100dvh-32px)]"
          labelledBy="shelf-book-lists-title"
        >
            <div className="product-dialog-header product-dialog-header-compact">
              <div className="product-dialog-title">
                <span className="product-dialog-title-icon"><AppIcon name="library" size={18} /></span>
                <div>
                  <h2 id="shelf-book-lists-title">{lang === 'zh' ? '书单管理' : 'Book Lists'}</h2>
                  <p>{lang === 'zh' ? '整理主题书单，快速定位要读的书' : 'Organize themed lists and find your next book'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBookLists(false)}
                className="icon-button"
                aria-label={lang === 'zh' ? '关闭书单管理' : 'Close list manager'}
                data-tip={lang === 'zh' ? '关闭' : 'Close'}
              >
                <AppIcon name="close" size={20} />
              </button>
            </div>
            <div className="product-dialog-body">
            <BookListManager
              lang={lang}
              embedded
              onOpenBook={selected => {
                setShowBookLists(false)
                handleSelectBook(selected)
              }}
            />
            </div>
        </ShelfDialog>
      )}

      {(showAddModal || editingBook) && (
        <div className="modal-overlay" onClick={closeBookModal}>
          <div className="modal-content product-dialog max-h-[calc(100dvh-32px)]" ref={bookDialog} role="dialog" aria-modal="true" aria-labelledby="shelf-book-dialog-title" tabIndex={-1}
            onClick={event => event.stopPropagation()} onKeyDown={event => {
              if (event.key === 'Escape') { event.stopPropagation(); closeBookModal() }
              else keepTaskDialogFocus(event)
            }}>
            <div className="product-dialog-header">
              <div className="product-dialog-title">
                <span className="product-dialog-title-icon"><AppIcon name={editingBook ? 'edit' : 'bookOpen'} size={19} /></span>
                <div>
                  <h2 id="shelf-book-dialog-title">{editingBook ? (lang === 'zh' ? '编辑书籍' : 'Edit Book') : t(lang, 'bookshelf.addBook')}</h2>
                  <p>{editingBook ? (lang === 'zh' ? '更新书籍信息与阅读标签' : 'Update book details and tags') : (lang === 'zh' ? '创建一个清晰、可持续学习的阅读条目' : 'Create a focused reading entry')}</p>
                </div>
              </div>
              <button type="button" onClick={closeBookModal} disabled={savingBook} className="icon-button shrink-0" aria-label={lang === 'zh' ? '关闭书籍窗口' : 'Close book dialog'} data-tip={lang === 'zh' ? '关闭' : 'Close'}>
                <AppIcon name="close" size={20} />
              </button>
            </div>
            
            <div className="product-dialog-body">
            <div className="space-y-4">
              {!editingBook && (
                <div className="product-dialog-callout flex flex-wrap items-center justify-between gap-3 rounded-lg p-3 text-sm">
                  <span className="min-w-0 flex-1 text-[var(--text-secondary)]">
                    {lang === 'zh'
                      ? '有电子书文件？导入后可自动带出书名、作者、封面与章节，同样可自由修改。'
                      : 'Have a book file? Import it to prefill title, author, cover, and chapters — all editable afterwards.'}
                  </span>
                  <button
                    type="button"
                    disabled={savingBook}
                    onClick={() => {
                      closeBookModal()
                      setShowDocumentUpload(true)
                    }}
                    className="btn-secondary min-h-10 shrink-0 !px-3 !text-sm"
                  >
                    <AppIcon name="upload" tone="blue" size={16} />
                    {lang === 'zh' ? '导入 EPUB / MOBI / PDF / TXT / MD' : 'Import EPUB / MOBI / PDF / TXT / MD'}
                  </button>
                </div>
              )}

              {/* Cover Upload */}
              <div className="product-dialog-section">
                <label className="product-dialog-label">
                  {lang === 'zh' ? '封面图片' : 'Cover Image'}
                </label>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    disabled={savingBook}
                    aria-label={lang === 'zh' ? '上传封面' : 'Upload cover'}
                    className="product-dialog-cover flex items-center justify-center cursor-pointer"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {getSafeImageSrc(newBookCover) ? (
                      <img src={getSafeImageSrc(newBookCover)!} alt="Cover" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    ) : (
                      <AppIcon name="camera" tone="blue" size={28} />
                    )}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleCoverUpload}
                    disabled={savingBook}
                    aria-label={lang === 'zh' ? '封面图片文件' : 'Cover image file'}
                    className="hidden"
                  />
                  <div className="text-sm text-[var(--text-secondary)]">
                    <span className="font-medium text-[var(--text-primary)]">{lang === 'zh' ? '上传封面' : 'Upload cover'}</span>
                    <span className="mt-1 block text-xs">{lang === 'zh' ? '建议使用竖版图片，可选' : 'Portrait image, optional'}</span>
                    {(newBookCover || readingCover || coverError) && (
                      <button
                        type="button"
                        disabled={savingBook}
                        onClick={() => { cancelCoverRead(); setNewBookCover('') }}
                        className="mt-2 block text-xs text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--text-primary)]"
                      >
                        {lang === 'zh' ? '移除图片' : 'Remove'}
                      </button>
                    )}
                  </div>
                </div>
                {readingCover && <p role="status" className="mt-2 text-sm text-[var(--text-secondary)]">{lang === 'zh' ? '正在读取封面图片...' : 'Reading cover image...'}</p>}
                {coverError && <p role="alert" className="mt-2 text-sm text-[var(--error)]">{coverError}</p>}
              </div>

              {/* Book Name */}
              <div className="product-dialog-section">
                <label className="product-dialog-label">
                  {t(lang, 'bookshelf.bookName')} <span className="product-dialog-required">*</span>
                </label>
                <input
                  type="text"
                  value={newBookName}
                  onChange={e => setNewBookName(e.target.value)}
                  placeholder={t(lang, 'bookshelf.bookNamePlaceholder')}
                  className="input-field"
                  autoFocus
                />
              </div>
              
              {/* Author */}
              <div className="product-dialog-section">
                <label className="product-dialog-label">
                  {t(lang, 'bookshelf.author')}
                </label>
                <input
                  type="text"
                  value={newBookAuthor}
                  onChange={e => setNewBookAuthor(e.target.value)}
                  placeholder={t(lang, 'bookshelf.authorPlaceholder')}
                  className="input-field"
                />
              </div>

              {/* Description */}
              {/* Description */}
              <div className="product-dialog-section">
                <label className="product-dialog-label">
                  {lang === 'zh' ? '一句话介绍' : 'Brief Description'}
                </label>
                <textarea
                  ref={descTextareaRef}
                  value={newBookDesc}
                  onChange={handleDescChange}
                  placeholder={lang === 'zh' ? '这本书讲了什么...' : 'What is this book about...'}
                  className="input-field min-h-[80px] resize-none overflow-hidden"
                  rows={3}
                />
              </div>

              {/* Tags Management */}
              <div className="product-dialog-section">
                <label className="product-dialog-label flex items-center gap-2">
                  <AppIcon name="tag" size={16} />{lang === 'zh' ? '标签' : 'Tags'}
                </label>
                
                {/* Existing Tags */}
                {editingTags.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {editingTags.map((tag, index) => (
                      <div 
                        key={index}
                        className="product-dialog-tag flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                      >
                        <span className="text-xs text-[var(--text-secondary)]">{tag.category}</span>
                        <span>·</span>
                        <span className="font-medium text-[var(--accent)]">{tag.name}</span>
                        <button
                          onClick={() => handleRemoveTag(tag)}
                          aria-label={lang === 'zh' ? `移除标签 ${tag.name}` : `Remove tag ${tag.name}`}
                          className="ml-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <AppIcon name="close" size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                
                {/* Add New Tag */}
                <div className="space-y-3">
                  <div className="text-xs font-medium text-[var(--text-secondary)] mb-2">
                    {lang === 'zh' ? '添加新标签' : 'Add New Tag'}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {lang === 'zh' ? '分类' : 'Category'}
                      </label>
                      <select
                        value={newTagCategory}
                        onChange={e => {
                          setNewTagCategory(e.target.value)
                          if (e.target.value !== '其他') {
                            setCustomCategory('')
                          }
                        }}
                        className="input-field w-full"
                      >
                        {categories.map(cat => (
                          <option key={cat} value={cat}>{getCategoryLabel(cat)}</option>
                        ))}
                      </select>
                      {newTagCategory === '其他' && (
                        <input
                          type="text"
                          value={customCategory}
                          onChange={e => setCustomCategory(e.target.value)}
                          placeholder={lang === 'zh' ? '输入自定义分类' : 'Enter custom category'}
                          className="input-field w-full mt-2"
                        />
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {lang === 'zh' ? '标签名' : 'Tag Name'}
                      </label>
                      <input
                        type="text"
                        value={newTagName}
                        onChange={e => setNewTagName(e.target.value)}
                        placeholder={lang === 'zh' ? '如：心理学' : 'e.g., Psychology'}
                        className="input-field w-full"
                        onKeyPress={e => e.key === 'Enter' && handleAddTag()}
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleAddTag}
                    disabled={!newTagName.trim() || (newTagCategory === '其他' && !customCategory.trim())}
                    className="btn-secondary product-dialog-action w-full disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <AppIcon name="plus" size={16} />
                    {lang === 'zh' ? '添加标签' : 'Add Tag'}
                  </button>
                </div>
                
                {editingBook && (
                  <button
                    onClick={() => handleGenerateTags(editingBook.id, newBookName, newBookAuthor, newBookDesc)}
                    className="text-xs text-[var(--accent)] hover:underline mt-3 block"
                    disabled={generatingTags}
                  >
                    <AppIcon name="sparkles" size={14} />{generatingTags ? t(lang, 'bookshelf.tags.generating') : (lang === 'zh' ? 'AI 生成标签' : 'AI Generate Tags')}
                  </button>
                )}
              </div>
            </div>
            </div>

            <div className="product-dialog-footer">
              <button
                onClick={closeBookModal}
                className="btn-secondary min-h-11 !border-transparent !bg-transparent !text-[var(--text-secondary)] hover:!bg-[var(--bg-secondary)]"
                disabled={savingBook}
              >
                {t(lang, 'bookshelf.cancel')}
              </button>
              <button
                onClick={editingBook ? handleUpdateBook : handleAddBook}
                className="btn-primary min-h-11"
                disabled={savingBook || readingCover || !!coverError || !newBookName.trim()}
              >
                {savingBook
                  ? (lang === 'zh' ? '保存中...' : 'Saving...')
                  : editingBook ? (lang === 'zh' ? '保存' : 'Save') : t(lang, 'bookshelf.add')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Document Upload Modal */}
      {showDocumentUpload && (
        <DocumentUpload
          lang={lang}
          initialFile={droppedUploadFile}
          onBookAdded={book => {
            setDroppedUploadFile(null)
            setBooks(getBooks())
            onSelectBook(book, 'reader')
          }}
          onClose={() => {
            setDroppedUploadFile(null)
            setShowDocumentUpload(false)
            window.requestAnimationFrame(() => addBookButton.current?.focus({ preventScroll: true }))
          }}
          onOpenSettings={onOpenSettings}
        />
      )}

      {/* Highlight import modal */}
      {showHighlightImport && (
        <HighlightImportDialog
          lang={lang}
          onImported={() => {
            setBooks(getBooks())
          }}
          onClose={() => setShowHighlightImport(false)}
        />
      )}

      {quickPractice && (
        <QuickPractice
          book={quickPractice.book}
          selection={quickPractice.selection}
          lang={lang}
          onClose={() => setQuickPractice(null)}
        />
      )}

      {/* Delete Confirm Modal */}
      {deleteConfirmBook && (
        <ShelfDialog
          onClose={() => setDeleteConfirmBook(null)}
          disabled={mutatingBooks}
          className="modal-content max-w-sm"
          labelledBy="shelf-delete-book-title"
        >
            <div className="text-center">
              <AppIcon name="alert" tone="red" size={46} className="mx-auto mb-4" />
              <h2 id="shelf-delete-book-title" className="text-xl font-bold mb-2">
                {lang === 'zh' ? '确认删除' : 'Confirm Delete'}
              </h2>
              <p className="text-[var(--text-secondary)] mb-2">
                {lang === 'zh' ? '确定要删除这本书吗？' : 'Are you sure you want to delete this book?'}
              </p>
              <p className="font-medium text-lg mb-4">《{deleteConfirmBook.name}》</p>
              <p className="text-sm text-[var(--status-danger-fg)] mb-6">
                {lang === 'zh'
                  ? '可在当前页面撤销；刷新或关闭页面后将无法恢复'
                  : 'You can undo on this page until it is refreshed or closed'}
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteConfirmBook(null)}
                  disabled={mutatingBooks}
                  className="btn-secondary flex-1"
                >
                  {lang === 'zh' ? '取消' : 'Cancel'}
                </button>
                <button
                  onClick={confirmDelete}
                  disabled={mutatingBooks}
                  className="flex-1 py-3 px-4 bg-red-600 hover:bg-red-700 text-white rounded-xl transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {mutatingBooks ? (lang === 'zh' ? '删除中...' : 'Deleting...') : (lang === 'zh' ? '确认删除' : 'Delete')}
                </button>
              </div>
            </div>
        </ShelfDialog>
      )}

      {/* Batch Delete Confirm Modal */}
      {showBatchDeleteConfirm && (
        <ShelfDialog
          onClose={() => setShowBatchDeleteConfirm(false)}
          disabled={mutatingBooks}
          className="modal-content max-w-sm"
          labelledBy="shelf-batch-delete-title"
        >
            <div className="text-center">
              <AppIcon name="alert" tone="red" size={46} className="mx-auto mb-4" />
              <h2 id="shelf-batch-delete-title" className="text-xl font-bold mb-2">
                {lang === 'zh' ? '批量删除确认' : 'Batch Delete Confirm'}
              </h2>
              <p className="text-[var(--text-secondary)] mb-2">
                {lang === 'zh' 
                  ? `确定要删除选中的 ${selectedBooks.size} 本书吗？` 
                  : `Delete ${selectedBooks.size} selected books?`}
              </p>
              <p className="text-sm text-[var(--status-danger-fg)] mb-6">
                {lang === 'zh'
                  ? '可在当前页面撤销；刷新或关闭页面后将无法恢复'
                  : 'You can undo on this page until it is refreshed or closed'}
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setShowBatchDeleteConfirm(false)}
                  disabled={mutatingBooks}
                  className="btn-secondary flex-1"
                >
                  {lang === 'zh' ? '取消' : 'Cancel'}
                </button>
                <button
                  onClick={confirmBatchDelete}
                  disabled={mutatingBooks}
                  className="flex-1 py-3 px-4 bg-red-600 hover:bg-red-700 text-white rounded-xl transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {mutatingBooks ? (lang === 'zh' ? '删除中...' : 'Deleting...') : (lang === 'zh' ? '确认删除' : 'Delete')}
                </button>
              </div>
            </div>
        </ShelfDialog>
      )}

      {/* Tag Management Modal */}
      {showTagManagement && (
        <ShelfDialog
          onClose={() => setShowTagManagement(false)}
          className="modal-content product-dialog product-dialog-wide max-h-[calc(100dvh-32px)]"
          labelledBy="shelf-tag-management-title"
        >
            <div className="product-dialog-header product-dialog-header-compact">
              <div className="product-dialog-title">
                <span className="product-dialog-title-icon"><AppIcon name="tag" size={18} /></span>
                <div>
                  <h2 id="shelf-tag-management-title">{lang === 'zh' ? '标签管理' : 'Tag Management'}</h2>
                  <p>{lang === 'zh' ? '统一维护标签和分类，修改会同步到书架' : 'Maintain tags and categories across your bookshelf'}</p>
                </div>
              </div>
              <button
                onClick={() => setShowTagManagement(false)}
                className="icon-button"
                aria-label={lang === 'zh' ? '关闭标签管理' : 'Close tag management'}
                data-tip={lang === 'zh' ? '关闭' : 'Close'}
              >
                <AppIcon name="close" size={20} />
              </button>
            </div>

            <div className="product-dialog-body">

            {/* Warning */}
            <div className="bg-[var(--status-warning-bg)] border-2 border-[var(--status-warning-border)] rounded-xl p-4 mb-6">
              <div className="flex items-start gap-3">
                <AppIcon name="alert" tone="amber" size={22} />
                <div>
                  <h3 className="font-bold text-[var(--status-warning-fg)] mb-1">
                    {lang === 'zh' ? '重要提示' : 'Important Notice'}
                  </h3>
                  <p className="text-sm text-[var(--text-secondary)]">
                    {lang === 'zh' 
                      ? '标签和分类是重要的索引信息。修改或删除标签会影响所有使用该标签的书籍，请谨慎操作。' 
                      : 'Tags and categories are important index information. Modifying or deleting tags will affect all books using them. Please proceed with caution.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Tags by Category */}
            <div className="space-y-6">
              {allCategories.map(category => {
                const categoryTags = allTags.filter(tag => tag.category === category)
                return (
                  <div key={category} className="card p-4">
                    <h3 className="font-bold text-lg mb-3 flex items-center gap-2">
                      <AppIcon name="folder" tone="accent" size={18} />
                      {getCategoryLabel(category)}
                      <span className="text-xs text-[var(--text-secondary)] font-normal">
                        ({categoryTags.length} {lang === 'zh' ? '个标签' : 'tags'})
                      </span>
                    </h3>
                    
                    <div className="space-y-2">
                      {categoryTags.map(tag => {
                        const bookCount = countBooksWithTag(tag)
                        const isEditing = editingGlobalTag?.name === tag.name && editingGlobalTag?.category === tag.category
                        
                        return (
                          <div 
                            key={`${tag.category}:${tag.name}`}
                            className={`p-3 bg-[var(--bg-secondary)] rounded-lg ${isEditing ? 'border-2 border-[var(--accent)]' : ''}`}
                          >
                            {isEditing ? (
                              <div className="space-y-3">
                                <div className="grid grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                                      {lang === 'zh' ? '分类' : 'Category'}
                                    </label>
                                    <input
                                      type="text"
                                      value={newGlobalTagCategory}
                                      onChange={e => setNewGlobalTagCategory(e.target.value)}
                                      placeholder={lang === 'zh' ? '如：社科' : 'e.g., Science'}
                                      className="input-field text-sm w-full"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                                      {lang === 'zh' ? '标签名' : 'Tag Name'}
                                    </label>
                                    <input
                                      type="text"
                                      value={newGlobalTagName}
                                      onChange={e => setNewGlobalTagName(e.target.value)}
                                      placeholder={lang === 'zh' ? '如：心理学' : 'e.g., Psychology'}
                                      className="input-field text-sm w-full"
                                    />
                                  </div>
                                </div>
                                <div className="flex flex-wrap justify-end gap-2">
                                  <button
                                    onClick={() => {
                                      setEditingGlobalTag(null)
                                      setNewGlobalTagName('')
                                      setNewGlobalTagCategory('')
                                    }}
                                    className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)]/35 hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    {lang === 'zh' ? '取消' : 'Cancel'}
                                  </button>
                                  <button
                                    onClick={handleUpdateGlobalTag}
                                    disabled={mutatingBooks || !newGlobalTagName.trim() || !newGlobalTagCategory.trim()}
                                    className="inline-flex min-h-10 items-center justify-center rounded-lg border border-emerald-700/30 bg-emerald-700 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {mutatingBooks ? (lang === 'zh' ? '保存中...' : 'Saving...') : (lang === 'zh' ? '保存' : 'Save')}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                                  <span className="min-w-0 break-words font-medium">{tag.name}</span>
                                  <span className="text-xs px-2 py-1 bg-[var(--accent)]/10 text-[var(--accent)] rounded">
                                    {bookCount} {lang === 'zh' ? '本书' : 'books'}
                                  </span>
                                </div>
                                <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:shrink-0">
                                  <button
                                    onClick={() => handleEditGlobalTag(tag)}
                                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/8 px-3 py-2 text-sm font-medium text-[var(--accent)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent)]/14 sm:flex-none"
                                  >
                                    <AppIcon name="edit" tone="amber" size={14} />
                                    {lang === 'zh' ? '编辑' : 'Edit'}
                                  </button>
                                  <button
                                    onClick={() => handleDeleteGlobalTag(tag)}
                                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-sm font-medium text-[var(--status-danger-fg)] transition-colors hover:opacity-90 sm:flex-none"
                                  >
                                    <AppIcon name="trash" size={14} />{lang === 'zh' ? '删除' : 'Delete'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            {allTags.length === 0 && (
              <div className="text-center py-12 text-[var(--text-secondary)]">
                <AppIcon name="tag" tone="violet" size={46} className="mx-auto mb-3" />
                <p>{lang === 'zh' ? '暂无标签' : 'No tags yet'}</p>
                <p className="text-sm mt-2">
                  {lang === 'zh' ? '在书籍编辑页面添加标签，或使用 AI 生成标签' : 'Add tags in book edit page or use AI to generate tags'}
                </p>
              </div>
            )}

            </div>

            <div className="product-dialog-footer">
              <button
                onClick={() => setShowTagManagement(false)}
                className="btn-primary w-full"
              >
                {lang === 'zh' ? '完成' : 'Done'}
              </button>
            </div>
        </ShelfDialog>
      )}

      {/* Delete Tag Confirm Modal */}
      {tagToDelete && (
        <ShelfDialog
          onClose={() => setTagToDelete(null)}
          disabled={mutatingBooks}
          className="modal-content max-w-md"
          labelledBy="shelf-delete-tag-title"
        >
            <div className="text-center">
              <AppIcon name="alert" tone="red" size={46} className="mx-auto mb-4" />
              <h2 id="shelf-delete-tag-title" className="text-xl font-bold mb-2 text-[var(--status-danger-fg)]">
                {lang === 'zh' ? '确认删除标签' : 'Confirm Delete Tag'}
              </h2>
              <div className="my-4 p-4 bg-[var(--bg-secondary)] rounded-xl">
                <div className="text-sm text-[var(--text-secondary)] mb-1">
                  {tagToDelete.category}
                </div>
                <div className="text-lg font-bold">
                  {tagToDelete.name}
                </div>
              </div>
              <div className="bg-[var(--status-danger-bg)] border border-[var(--status-danger-border)] rounded-lg p-4 mb-4">
                <p className="text-sm text-[var(--status-danger-fg)] font-medium mb-2">
                  <AppIcon name="alert" size={16} />{lang === 'zh' ? '此操作将影响以下内容：' : 'This action will affect:'}
                </p>
                <ul className="text-sm text-[var(--text-secondary)] text-left space-y-1">
                  <li>• {countBooksWithTag(tagToDelete)} {lang === 'zh' ? '本书将失去此标签' : 'books will lose this tag'}</li>
                  <li>• {lang === 'zh' ? '无法撤销此操作' : 'This action cannot be undone'}</li>
                  <li>• {lang === 'zh' ? '可能影响书籍的分类和检索' : 'May affect book categorization and search'}</li>
                </ul>
              </div>
              <p className="text-sm text-[var(--text-secondary)] mb-6">
                {lang === 'zh' ? '确定要删除这个标签吗？' : 'Are you sure you want to delete this tag?'}
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setTagToDelete(null)}
                  disabled={mutatingBooks}
                  className="btn-secondary flex-1"
                >
                  {lang === 'zh' ? '取消' : 'Cancel'}
                </button>
                <button
                  onClick={confirmDeleteGlobalTag}
                  disabled={mutatingBooks}
                  className="flex-1 py-3 px-4 bg-red-600 hover:bg-red-700 text-white rounded-xl transition-colors font-bold disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {mutatingBooks ? (lang === 'zh' ? '删除中...' : 'Deleting...') : (lang === 'zh' ? '确认删除' : 'Confirm Delete')}
                </button>
              </div>
            </div>
        </ShelfDialog>
      )}
    </div>
  )
}
