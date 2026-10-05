import { Language } from './i18n'
import { logger } from './logger'
import {
  BACKUP_DATA_VERSION,
  normalizeBookLists,
  normalizeBookRelations,
  normalizeImportData
} from './backupValidation'
import {
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_PART_PAYLOAD_BYTES,
  MAX_BACKUP_PARTS
} from './dataLimits'
import { createLocalId } from './localId'
import { clampCompletedPhaseCount } from './learningProgress'
import {
  AIUsageRecord,
  AIUsageSummary,
  MAX_AI_USAGE_RECORDS,
  summarizeAIUsage
} from './aiUsage'
import {
  initDB,
  getSettings as getIndexedDBSettings,
  saveSettings as saveIndexedDBSettings,
  getBooks as getIndexedDBBooks,
  getAIUsageRecords as getIndexedDBAIUsageRecords,
  getBookOrganization as getIndexedDBBookOrganization,
  getBook as getIndexedDBBook,
  saveBooks as saveIndexedDBBooks,
  saveAIUsageRecords as saveIndexedDBAIUsageRecords,
  saveBookOrganization as saveIndexedDBBookOrganization,
  saveBook as saveIndexedDBBook,
  saveExistingBook as saveExistingIndexedDBBook,
  restoreDeletedBook as restoreDeletedIndexedDBBook,
  deleteExistingBookById as deleteExistingIndexedDBBook
} from './db'
import type {
  BookList,
  BookOrganizationData,
  BookOrganizationSnapshot,
  BookRelation,
  BookRelationType
} from './bookRelations'
import { getBookRelationIdentity } from './bookRelations'
import { migrateToTokenDanceAfterSunset } from './aiProviderPolicy'
import { createSampleBook, SAMPLE_BOOK_DATA_VERSION, SAMPLE_BOOK_ID, SAMPLE_BOOK_SEEDED_KEY } from './sampleBook'
import { isLocalAuthBypassEnabled } from './accountClient'

export type Theme = 'dark' | 'light' | 'cyber'
export type BookStatus = 'unread' | 'reading' | 'finished'

// 笔记记录
export interface NoteRecord {
  id: string
  type: 'note' | 'teaching'  // 普通笔记或旧版教学模拟记录
  content: string
  aiReview?: string          // 仅兼容旧版教学模拟记录，普通笔记不会生成
  phaseId?: string           // 关联的阶段
  createdAt: number
  /** 原文划线：划线内容与所在章节，便于回到原文核对。 */
  quote?: string
  chapterIndex?: number
  chapterTitle?: string
  /** 划线在 documentContent 中的起始偏移，用于精确回到原文位置。 */
  offset?: number
  /** 记录来源：站内阅读划线、手工笔记、外部阅读器导入。 */
  source?: NoteSource
  /** 划线颜色，仅站内阅读器使用；缺省按黄色展示。 */
  color?: HighlightColor
  /** 用户自定义标签，用于按主题筛选划线笔记。 */
  tags?: string[]
}

export type NoteSource = 'reading' | 'manual' | 'import' | 'practice'

/** 划线颜色与书签颜色共用一套取值。 */
export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink'

/** 书籍章节定位（不复制正文，只保存偏移量，避免快照体积翻倍）。 */
export interface BookChapter {
  title: string
  start: number
  length: number
  /**
   * 标题层级（1-6）：1 为卷 / 部，2 为章，3 为节，依此类推。
   * 目录按它呈现章节、标题、子标题的层次；旧数据缺省时由阅读器按标题文本推断。
   */
  level?: number
}

/**
 * 阅读书签。只记录位置与摘要，不复制原文：
 * - offset 是 documentContent 中的字符偏移，章节结构变化后仍能定位；
 * - sectionIndex 不落库，阅读时按 sections 现算，避免分节规则调整后失效。
 */
export interface BookBookmark {
  id: string
  /** 对应 book.chapters 的下标；没有章节结构时为 -1。 */
  chapterIndex: number
  offset: number
  chapterTitle?: string
  /** 书签位置的原文摘要，便于在列表中辨认。 */
  snippet: string
  /** 用户备注，可留空。 */
  label?: string
  color?: HighlightColor
  createdAt: number
}

// 费曼实践记录
export interface PracticeRecord {
  id: string
  bookId: string
  sessionId?: string       // 教学与后续角色问答所属的同一学习会话
  content: string           // 用户的教学输出
  aiReview: string          // AI 点评
  scores: {
    accuracy: number        // 理解准确度 0-100
    completeness: number    // 内容完整度 0-100
    clarity: number         // 表达清晰度 0-100
    overall: number         // 综合评分 0-100
  }
  passed: boolean           // 是否合格 (overall >= 60)
  createdAt: number
}

// 角色类型（包含批评者）
export type PersonaType = 'elementary' | 'college' | 'professional' | 'scientist' | 'entrepreneur' | 'teacher' | 'investor' | 'user' | 'competitor' | 'nitpicker'

// 角色问答
export interface PersonaAnswerAttempt {
  userAnswer: string
  answeredAt: number
  aiReview: string
  score: number
  passed: boolean
  reviewedAt: number
}

export interface PersonaQuestion {
  persona: PersonaType      // 角色类型
  personaName: string       // 角色名称（中文）
  question: string          // 问题
  userAnswer?: string       // 用户回答
  answeredAt?: number       // 回答时间
  aiReview?: string         // AI 点评
  score?: number            // 得分 0-100
  passed?: boolean          // 是否通过
  reviewedAt?: number       // 评审时间
  attempts?: PersonaAnswerAttempt[] // 每次回答与点评，保留未通过记录
}

// 问答实践记录
export interface QAPracticeRecord {
  id: string
  bookId: string
  sessionId?: string       // 绑定生成这些问题时采用的教学会话
  questions: PersonaQuestion[]  // 3个角色的问题
  allPassed: boolean            // 是否全部通过
  createdAt: number
  updatedAt: number
}

// 书籍标签（AI 生成）
export interface BookTag {
  name: string             // 标签名称，如 "心理学"、"社会心理学"
  category: string         // 分类，如 "社科"、"文学"、"科技"
}

export interface BookAnalysisTask {
  status: 'running' | 'completed' | 'failed'
  completedPhaseIds: string[]
  currentPhaseId?: string
  startedAt: number
  updatedAt: number
  error?: string
}

export interface Book {
  id: string
  name: string
  author?: string
  cover?: string           // 封面图 URL 或 base64
  description?: string     // 一句话介绍
  tags?: BookTag[]         // AI 生成的标签
  documentContent?: string // 上传的文档内容（作为知识库）
  /** 章节定位表（标题 + 在 documentContent 中的起止），用于站内阅读与划线定位。 */
  chapters?: BookChapter[]
  /** 阅读书签（含位置与摘要），与笔记、划线分开保存。 */
  bookmarks?: BookBookmark[]
  status: BookStatus
  currentPhase: number
  noteRecords: NoteRecord[]
  responses: Record<string, string>
  practiceRecords: PracticeRecord[]
  qaPracticeRecords: QAPracticeRecord[]  // 问答实践记录（支持多条）
  recommendations?: string // AI 生成的推荐内容
  readingProgress?: {      // 阅读进度（页码）
    currentPage: number
    totalPages: number
    percentage: number
  }
  bestScore: number
  createdAt: number
  updatedAt: number
  /** Marks the bundled first-visit example; users can delete it like any other book. */
  isSample?: boolean
  /** Allows bundled sample content to be refreshed without touching user books. */
  sampleDataVersion?: number
  /** Internal marker for the lightweight cloud bookshelf snapshot. */
  _summaryOnly?: boolean
  /** Persisted state for resumable six-phase AI analysis. */
  analysisTask?: BookAnalysisTask
}

export interface CustomQuote {
  text: string
  author: string
  isPreset?: boolean  // 标记是否为预设金句
}

export interface AppSettings {
  apiKey: string
  aiProvider?: 'tokendance' | 'deepseek'
  language: Language
  theme: Theme
  hideApiKeyAlert: boolean
  aiDataConsent?: boolean
  personalizationAnalyticsEnabled?: boolean
  /** Enables the opt-in assistant memory layer. Only explicit memory requests are stored. */
  assistantMemoryEnabled?: boolean
  quotes: CustomQuote[]  // 改名，包含预设和自定义
  quotesInitialized?: boolean  // 标记是否已初始化预设金句
}

const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  aiProvider: 'tokendance',
  language: 'zh',
  theme: 'light',
  hideApiKeyAlert: false,
  aiDataConsent: false,
  personalizationAnalyticsEnabled: true,
  assistantMemoryEnabled: true,
  quotes: [],
  quotesInitialized: false
}

// Placeholder only: the real TokenDance key stays encrypted on the server.
// Browser AI requests are sent through the authenticated server proxy.
export const SERVER_MANAGED_API_KEY = 'server-managed'

let settingsCache: AppSettings = DEFAULT_SETTINGS
let booksCache: Book[] = []
let aiUsageCache: AIUsageRecord[] = []
let bookListsCache: BookList[] = []
let bookRelationsCache: BookRelation[] = []
let initializationPromise: Promise<void> | null = null
let initializationIdentity: string | null = null
let storeEpoch = 0
let settingsWriteQueue = Promise.resolve()
let booksWriteQueue = Promise.resolve()
let aiUsageWriteQueue = Promise.resolve()
let bookOrganizationWriteQueue = Promise.resolve()
let cloudWriteQueue = Promise.resolve()
let cloudSettingsWriteQueue = Promise.resolve()
let cloudSnapshotTimer: ReturnType<typeof setTimeout> | null = null
let cloudSnapshotPending = false
let cloudSnapshotQueued = false
let cloudMode = false
const MAX_CLOUD_SNAPSHOT_BYTES = 19 * 1024 * 1024
type PersistenceErrorEntry = { scope: string; error: unknown }
let persistenceErrors: PersistenceErrorEntry[] = []
const persistenceErrorListeners = new Set<(error: unknown | null) => void>()
const aiUsageListeners = new Set<() => void>()
const booksListeners = new Set<() => void>()
export type PersistenceErrorCode = 'auth' | 'payload-too-large' | 'network' | 'server' | 'local' | 'unknown'
export type PersistenceErrorInfo = Error & { scope?: string; code?: PersistenceErrorCode; status?: number; retryable?: boolean }

type StoreInitializationOptions = { authenticated?: boolean; userId?: string | null }

function storeIdentity(options: StoreInitializationOptions): string {
  if (options.userId) return `account:${options.userId}`
  if (options.authenticated === true) return 'account:unknown'
  if (options.authenticated === false) return 'anonymous'
  if (isLocalAuthBypassEnabled()) return 'local'
  return initializationIdentity || 'anonymous'
}

function assertStoreEpoch(epoch: number): void {
  if (storeEpoch !== epoch) throw new Error('STORE_SESSION_CHANGED')
}

function notifyBooksChanged(): void {
  booksListeners.forEach(listener => {
    try {
      listener()
    } catch (error) {
      logger.error('Books listener failed:', error)
    }
  })
}

function setBooksCache(books: Book[]): void {
  booksCache = books
  notifyBooksChanged()
}

function normalizePersistenceError(scope: string, error: unknown): PersistenceErrorInfo {
  const normalized = (error instanceof Error ? error : new Error(String(error || '数据保存失败。'))) as PersistenceErrorInfo
  normalized.scope = normalized.scope || scope
  if (!normalized.code) {
    const status = normalized.status
    const message = normalized.message
    normalized.code = status === 401 || status === 403 || /未登录|登录状态|unauthori[sz]ed|forbidden/i.test(message)
      ? 'auth'
      : status === 413 || /超过 .*限制|payload too large|request entity too large/i.test(message)
        ? 'payload-too-large'
        : !scope.startsWith('cloud-')
          ? 'local'
          : status !== undefined && status >= 400 && status < 500
            ? 'server'
            : /网络|timeout|timed out|fetch|aborted|中止|请求失败/i.test(message) || (status !== undefined && status >= 500)
              ? 'network'
              : 'unknown'
  }
  normalized.retryable = normalized.retryable ?? (normalized.code === 'network' || normalized.code === 'server')
  return normalized
}

function reportPersistenceError(scope: string, error: unknown): void {
  const normalized = normalizePersistenceError(scope, error)
  persistenceErrors = [...persistenceErrors.filter(entry => entry.scope !== scope), { scope, error: normalized }]
  persistenceErrorListeners.forEach(listener => {
    try {
      listener(normalized)
    } catch (listenerError) {
      logger.error('Persistence error listener failed:', listenerError)
    }
  })
}

function clearPersistenceErrors(scope?: string): void {
  const next = scope ? persistenceErrors.filter(entry => entry.scope !== scope) : []
  if (next.length === persistenceErrors.length) return
  persistenceErrors = next
  if (persistenceErrors.length === 0) {
    persistenceErrorListeners.forEach(listener => {
      try {
        listener(null)
      } catch (listenerError) {
        logger.error('Persistence status listener failed:', listenerError)
      }
    })
  }
}

async function fetchWithRetry(
  input: RequestInfo | URL,
  init: RequestInit,
  attempts = 3,
  options: { retryStatuses?: Set<number>; timeoutMs?: number } = {},
): Promise<Response> {
  const retryStatuses = options.retryStatuses || new Set([408, 425, 429, 500, 502, 503, 504])
  const timeoutMs = options.timeoutMs || 12_000
  let response: Response | undefined
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = typeof AbortController !== 'undefined' && !init.signal ? new AbortController() : null
    const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      response = await fetch(input, controller ? { ...init, signal: controller.signal } : init)
      if (response.ok || !retryStatuses.has(response.status) || attempt === attempts - 1) return response
    } catch (error) {
      if (attempt === attempts - 1) throw error
    } finally {
      if (timeout !== null) clearTimeout(timeout)
    }
    if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
  }
  if (!response) throw new Error('数据请求失败。')
  return response
}

async function toCloudPersistenceError(response: Response, fallback: string): Promise<PersistenceErrorInfo> {
  let message = fallback
  try {
    const payload = await response.clone().json() as { error?: unknown }
    if (typeof payload.error === 'string' && payload.error.trim()) message = payload.error
  } catch { /* preserve the fallback when the response is not JSON */ }
  const error = new Error(message) as PersistenceErrorInfo
  error.status = response.status
  return error
}

function enqueueCloudSnapshot(options: { books?: Book[] } = {}): void {
  // Collapse rapid mutations into one request carrying the newest state.
  if (cloudSnapshotQueued) {
    cloudSnapshotPending = true
    return
  }
  cloudSnapshotQueued = true
  cloudWriteQueue = cloudWriteQueue.then(async () => {
    const payload = {
      version: DATA_VERSION,
      exportDate: Date.now(),
      settings: { ...cloneForStorage(settingsCache), apiKey: '' },
      // Book mutations use the versioned single-book endpoint. Keeping books
      // out of auxiliary snapshots prevents an older settings/usage write
      // from silently replacing a newer learning record.
      books: cloneForStorage((options.books || []).filter(book => !book.isSample && book.id !== 'sample-the-kite-runner')),
      aiUsageRecords: cloneForStorage(aiUsageCache),
      bookLists: cloneForStorage(bookListsCache),
      bookRelations: cloneForStorage(bookRelationsCache),
    }
    const body = JSON.stringify(payload)
    const bodyBytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(body).byteLength : body.length
    if (bodyBytes > MAX_CLOUD_SNAPSHOT_BYTES) {
      const error = new Error('保存内容超过 20 MB 限制，请先导出备份或减少单本书文档内容。') as PersistenceErrorInfo
      error.code = 'payload-too-large'
      throw error
    }
    const response = await fetchWithRetry('/api/account/import/', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body,
    })
    if (!response.ok) throw await toCloudPersistenceError(response, '学习数据保存失败。')
    clearPersistenceErrors('cloud-snapshot')
  }).catch(error => {
    reportPersistenceError('cloud-snapshot', error)
    logger.error('Failed to persist cloud snapshot:', error)
  }).finally(() => {
    cloudSnapshotQueued = false
    if (cloudSnapshotPending) {
      cloudSnapshotPending = false
      enqueueCloudSnapshot()
    }
  })
}

function queueCloudSnapshot(): void {
  cloudSnapshotPending = true
  if (cloudSnapshotTimer !== null) clearTimeout(cloudSnapshotTimer)
  cloudSnapshotTimer = setTimeout(() => {
    cloudSnapshotTimer = null
    if (!cloudSnapshotPending) return
    cloudSnapshotPending = false
    enqueueCloudSnapshot()
  }, 120)
}

function flushScheduledCloudSnapshot(): void {
  if (cloudSnapshotTimer !== null) {
    clearTimeout(cloudSnapshotTimer)
    cloudSnapshotTimer = null
  }
  if (cloudSnapshotPending) {
    cloudSnapshotPending = false
    enqueueCloudSnapshot()
  }
}

async function drainCloudWrites(): Promise<void> {
  let pending: Promise<void>
  do {
    flushScheduledCloudSnapshot()
    pending = cloudWriteQueue
    await pending
  } while (pending !== cloudWriteQueue || cloudSnapshotPending)
}

function queueCloudSettings(settings: AppSettings): void {
  const payload = { ...cloneForStorage(settings), apiKey: '' }
  cloudSettingsWriteQueue = cloudSettingsWriteQueue.then(async () => {
    const response = await fetchWithRetry('/api/account/data/', {
      method: 'PUT', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: payload }),
    })
    if (!response.ok) throw await toCloudPersistenceError(response, '设置保存失败。')
    clearPersistenceErrors('cloud-settings')
  }).catch(error => {
    reportPersistenceError('cloud-settings', error)
    logger.error('Failed to persist cloud settings:', error)
  })
}

function queueCloudBookDeletion(id: string): void {
  cloudWriteQueue = cloudWriteQueue.then(async () => {
    const response = await fetchWithRetry(`/api/account/books/${encodeURIComponent(id)}/`, { method: 'DELETE', credentials: 'include' })
    if (!response.ok) throw await toCloudPersistenceError(response, '书籍删除失败。')
    clearPersistenceErrors(`cloud-book:${id}`)
  }).catch(error => {
    reportPersistenceError(`cloud-book:${id}`, error)
    logger.error('Failed to delete cloud book:', error)
  })
}

function queueCloudBookUpsert(book: Book, options?: { expectedUpdatedAt?: number; baseBook?: Book }): void {
  const payload = cloneForStorage(book)
  cloudWriteQueue = cloudWriteQueue.then(async () => {
    const response = await fetchWithRetry('/api/account/books/', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: payload,
        ...(options?.expectedUpdatedAt !== undefined ? {
          expectedUpdatedAt: options.expectedUpdatedAt,
          baseBook: cloneForStorage(options.baseBook),
        } : {}),
      }),
    })
    if (!response.ok) throw await toCloudPersistenceError(response, '书籍保存失败。')
    clearPersistenceErrors(`cloud-book:${book.id}`)
  }).catch(error => {
    reportPersistenceError(`cloud-book:${book.id}`, error)
    logger.error('Failed to persist cloud book:', error)
  })
}

function queueCloudBookRestore(id: string): void {
  cloudWriteQueue = cloudWriteQueue.then(async () => {
    const response = await fetchWithRetry('/api/account/recycle-bin/', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: id, action: 'restore' }),
    })
    if (!response.ok) throw await toCloudPersistenceError(response, '书籍恢复失败。')
    clearPersistenceErrors(`cloud-book:${id}`)
  }).catch(error => {
    reportPersistenceError(`cloud-book:${id}`, error)
    logger.error('Failed to restore cloud book:', error)
  })
}

export function subscribeToPersistenceErrors(listener: (error: unknown | null) => void): () => void {
  persistenceErrorListeners.add(listener)
  return () => persistenceErrorListeners.delete(listener)
}

export function subscribeToBooks(listener: () => void): () => void {
  booksListeners.add(listener)
  return () => booksListeners.delete(listener)
}

function cloneForStorage<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value))
}

function validScore(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : 0
}

function legacyLearningSessionId(bookId: string): string {
  return `legacy:${bookId}`
}

function normalizeBookLearningState(book: Book): Book {
  if (book._summaryOnly) {
    return {
      ...book,
      currentPhase: clampCompletedPhaseCount(book.currentPhase, 6),
      bestScore: validScore(book.bestScore),
      noteRecords: [],
      responses: {},
      practiceRecords: [],
      qaPracticeRecords: []
    }
  }
  const legacySessionId = legacyLearningSessionId(book.id)
  const practiceRecords = (book.practiceRecords || []).map(record => {
    const overall = validScore(record.scores?.overall)
    return {
      ...record,
      sessionId: record.sessionId || legacySessionId,
      passed: overall >= 60
    }
  })
  const qaPracticeRecords = (book.qaPracticeRecords || []).map(record => {
    const questions = (record.questions || []).map(question => {
      const attempts = (question.attempts || []).map(attempt => {
        const score = validScore(attempt.score)
        return { ...attempt, score, passed: score >= 60 }
      })
      const latestAttempt = attempts.at(-1)
      if (latestAttempt) {
        return {
          ...question,
          userAnswer: latestAttempt.userAnswer,
          answeredAt: latestAttempt.answeredAt,
          aiReview: latestAttempt.aiReview,
          score: latestAttempt.score,
          passed: latestAttempt.passed,
          reviewedAt: latestAttempt.reviewedAt,
          attempts
        }
      }
      if (question.score === undefined) {
        const { passed: _passed, ...unscoredQuestion } = question
        return unscoredQuestion
      }
      const score = validScore(question.score)
      return { ...question, score, passed: score >= 60 }
    })
    return {
      ...record,
      sessionId: record.sessionId || legacySessionId,
      questions,
      allPassed: isQAPracticeRecordComplete(questions)
    }
  })
  const normalized = {
    ...book,
    currentPhase: clampCompletedPhaseCount(book.currentPhase, 6),
    practiceRecords,
    qaPracticeRecords
  }
  const bestScore = calculateFinalScore(normalized)
  const hasLearningActivity = normalized.currentPhase > 0 ||
    (normalized.noteRecords || []).length > 0 ||
    Object.keys(normalized.responses || {}).length > 0 ||
    practiceRecords.length > 0 ||
    qaPracticeRecords.length > 0
  const status: BookStatus = normalized.currentPhase === 6 && bestScore > 0
    ? 'finished'
    : hasLearningActivity
      ? 'reading'
      : 'unread'

  return { ...normalized, bestScore, status }
}

export async function initializeStore(options: StoreInitializationOptions = {}): Promise<void> {
  if (typeof window === 'undefined') return
  const identity = storeIdentity(options)
  if (initializationPromise && initializationIdentity === identity) return initializationPromise
  if (initializationPromise && initializationIdentity !== identity) resetStoreCache()

  const epoch = storeEpoch
  initializationIdentity = identity

  initializationPromise = (async () => {
    // Logged-in production users use the server-backed snapshot. IndexedDB is
    // intentionally skipped here; it is only read by the one-time migration flow.
    if (process.env.NODE_ENV !== 'test' && !isLocalAuthBypassEnabled()) {
      let authenticated = options.authenticated
      if (authenticated === undefined) {
        const accountResponse = await fetchWithRetry('/api/auth/me/', { credentials: 'include', cache: 'no-store' }, 3, {
          retryStatuses: new Set([408, 425, 429, 500, 502, 503, 504]),
        })
        assertStoreEpoch(epoch)
        if (accountResponse.status === 401 || accountResponse.status === 403) {
          authenticated = false
        } else {
          if (accountResponse.status === 503) throw new Error('学习数据服务暂不可用，请稍后重试。')
          if (!accountResponse.ok) throw new Error('登录状态已失效，请重新登录。')
          const account = await accountResponse.json() as { user?: unknown }
          assertStoreEpoch(epoch)
          authenticated = Boolean(account.user)
        }
      }
      if (!authenticated) {
        cloudMode = false
      } else {
          const [cloudResponse, keyStatus] = await Promise.all([
            fetchWithRetry('/api/account/data/?format=core', { credentials: 'include', cache: 'no-store' }, 3, {
              retryStatuses: new Set([408, 425, 429, 500, 502, 503, 504]),
            }),
            fetch('/api/account/api-key/', { credentials: 'include', cache: 'no-store' }).catch(() => null),
          ])
          assertStoreEpoch(epoch)
          if (cloudResponse.status === 401 || cloudResponse.status === 403) throw new Error('登录状态已失效，请重新登录。')
          if (cloudResponse.status === 503) throw new Error('学习数据服务暂时繁忙，请稍后重试。')
          if (!cloudResponse.ok) throw new Error(`无法读取学习数据（HTTP ${cloudResponse.status}）。`)
          const cloudPayload = await cloudResponse.json()
          assertStoreEpoch(epoch)
          const normalized = normalizeImportData(cloudPayload)
          if (!normalized.valid) throw new Error(normalized.error)
          const data = normalized.data
          cloudMode = true
          const keyPayload = keyStatus?.ok === true
            ? await keyStatus.json().catch(() => ({})) as { configured?: unknown; providers?: { tokendance?: unknown; deepseek?: unknown } }
            : {}
          assertStoreEpoch(epoch)
          const configuredProvider = data.settings.aiProvider === 'deepseek' ? 'deepseek' : 'tokendance'
          const serverKeyConfigured = Boolean(keyPayload.providers
            ? keyPayload.providers[configuredProvider]
            : keyPayload.configured)
          settingsCache = migrateToTokenDanceAfterSunset({ ...DEFAULT_SETTINGS, ...data.settings, apiKey: serverKeyConfigured ? SERVER_MANAGED_API_KEY : '' })
          setBooksCache(data.books.filter(book => !book.isSample && book.id !== 'sample-the-kite-runner').map(normalizeBookLearningState))
          if (booksCache.length === 0) setBooksCache([createSampleBook()])
          aiUsageCache = data.aiUsageRecords.slice(-MAX_AI_USAGE_RECORDS)
          const bookIds = new Set(booksCache.map(book => book.id))
          const normalizedLists = normalizeBookLists(data.bookLists, bookIds)
          const normalizedRelations = normalizeBookRelations(data.bookRelations, bookIds)
          if (!normalizedLists.valid) throw new Error(normalizedLists.error)
          if (!normalizedRelations.valid) throw new Error(normalizedRelations.error)
          bookListsCache = normalizedLists.data
          bookRelationsCache = normalizedRelations.data
          return
      }
    }

    await initDB()
    assertStoreEpoch(epoch)
    const [settings, books, aiUsageRecords, bookOrganization] = await Promise.all([
      getIndexedDBSettings(),
      getIndexedDBBooks(),
      getIndexedDBAIUsageRecords(),
      getIndexedDBBookOrganization()
    ])
    assertStoreEpoch(epoch)

    const quotes = settings.quotes || (settings as any).customQuotes || []
    const theme = settings.theme === 'cyber' ? 'light' : settings.theme
    const migratedSettings = migrateToTokenDanceAfterSunset({
      ...DEFAULT_SETTINGS,
      ...settings,
      theme,
      quotes,
      quotesInitialized: settings.quotesInitialized || false
    })
    settingsCache = migratedSettings
    if (settings.theme === 'cyber' || migratedSettings !== settings) {
      saveSettings(migratedSettings)
    }
    const loadedBooks = Array.isArray(books) ? books : []
    setBooksCache(loadedBooks.map(normalizeBookLearningState))
    const legacySample = booksCache.find(book => book.isSample && book.id === 'sample-the-kite-runner')
    if (legacySample && legacySample.sampleDataVersion !== SAMPLE_BOOK_DATA_VERSION) {
      const refreshedSample = createSampleBook()
      setBooksCache(booksCache.map(book => book.id === refreshedSample.id ? refreshedSample : book))
      await saveIndexedDBBook(refreshedSample)
    }
    if (booksCache.length === 0 && process.env.NODE_ENV !== 'test' && typeof localStorage !== 'undefined' && !localStorage.getItem(SAMPLE_BOOK_SEEDED_KEY)) {
      const sampleBook = createSampleBook()
      setBooksCache([sampleBook])
      localStorage.setItem(SAMPLE_BOOK_SEEDED_KEY, 'true')
      await saveIndexedDBBooks([sampleBook])
    }
    aiUsageCache = Array.isArray(aiUsageRecords)
      ? aiUsageRecords.slice(-MAX_AI_USAGE_RECORDS)
      : []
    const bookIds = new Set(loadedBooks.map(book => book.id))
    const normalizedLists = normalizeBookLists(bookOrganization.lists, bookIds)
    const normalizedRelations = normalizeBookRelations(bookOrganization.relations, bookIds)
    if (!normalizedLists.valid) throw new Error(normalizedLists.error)
    if (!normalizedRelations.valid) throw new Error(normalizedRelations.error)
    bookListsCache = normalizedLists.data
    bookRelationsCache = normalizedRelations.data

    if (bookListsCache.length === 0 && bookRelationsCache.length === 0) {
      if (typeof localStorage !== 'undefined') {
        const legacyLists = localStorage.getItem('feynman-book-lists')
        const legacyRelations = localStorage.getItem('feynman-book-relations')
        if (legacyLists || legacyRelations) {
          try {
            const migratedLists = normalizeBookLists(legacyLists ? JSON.parse(legacyLists) : [], bookIds)
            const migratedRelations = normalizeBookRelations(legacyRelations ? JSON.parse(legacyRelations) : [], bookIds)
            if (migratedLists.valid && migratedRelations.valid) {
              bookListsCache = migratedLists.data
              bookRelationsCache = migratedRelations.data
              await saveIndexedDBBookOrganization({ lists: bookListsCache, relations: bookRelationsCache })
              localStorage.removeItem('feynman-book-lists')
              localStorage.removeItem('feynman-book-relations')
            }
          } catch (error) {
            logger.warn('Legacy book organization data could not be migrated:', error)
          }
        }
      }
    }
    booksCache.forEach((book, index) => {
      if (book !== loadedBooks[index]) persistBook(book)
    })
  })().catch(error => {
    if (storeEpoch === epoch) {
      initializationPromise = null
      initializationIdentity = null
    }
    throw error
  })

  return initializationPromise
}

export function getSettings(): AppSettings {
  return settingsCache
}

export async function reloadSettingsFromPersistence(): Promise<AppSettings> {
  if (cloudMode) {
    const response = await fetch('/api/account/data/?format=core', { credentials: 'include', cache: 'no-store' })
    if (!response.ok) throw new Error('无法读取设置。')
    const payload = await response.json()
    const normalized = normalizeImportData(payload)
    if (!normalized.valid) throw new Error(normalized.error)
    let serverKeyConfigured = false
    try {
      const keyStatus = await fetch('/api/account/api-key/', { credentials: 'include', cache: 'no-store' })
      if (keyStatus.ok) {
        const keyPayload = await keyStatus.json() as { configured?: unknown; providers?: { tokendance?: unknown; deepseek?: unknown } }
        const configuredProvider = normalized.data.settings.aiProvider === 'deepseek' ? 'deepseek' : 'tokendance'
        serverKeyConfigured = Boolean(keyPayload.providers
          ? keyPayload.providers[configuredProvider]
          : keyPayload.configured)
      }
    } catch { /* preserve settings when key status cannot be read */ }
    settingsCache = migrateToTokenDanceAfterSunset({ ...DEFAULT_SETTINGS, ...normalized.data.settings, apiKey: serverKeyConfigured ? SERVER_MANAGED_API_KEY : '' })
    return settingsCache
  }
  await settingsWriteQueue
  const storedSettings = await getIndexedDBSettings()
  const quotes = storedSettings.quotes || (storedSettings as any).customQuotes || []
  settingsCache = migrateToTokenDanceAfterSunset({
    ...DEFAULT_SETTINGS,
    ...storedSettings,
    theme: storedSettings.theme === 'cyber' ? 'light' : storedSettings.theme,
    quotes,
    quotesInitialized: storedSettings.quotesInitialized || false
  })
  return settingsCache
}

export function saveSettings(settings: AppSettings): void {
  settingsCache = migrateToTokenDanceAfterSunset(settings)
  const snapshot = cloneForStorage(settingsCache)
  if (cloudMode) {
    queueCloudSettings(snapshot)
    return
  }
  settingsWriteQueue = settingsWriteQueue
    .then(
      async () => { await saveIndexedDBSettings(snapshot); clearPersistenceErrors('settings') },
      async () => { await saveIndexedDBSettings(snapshot); clearPersistenceErrors('settings') }
    )
    .catch(error => {
      reportPersistenceError('settings', error)
      logger.error('Failed to persist settings to IndexedDB:', error)
    })
}

export function saveSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): AppSettings {
  const nextSettings = { ...settingsCache, [key]: value }
  saveSettings(nextSettings)
  return nextSettings
}

export function addQuoteFromSelection(text: string, author = '用户摘录'): AppSettings {
  const normalizedText = text.replace(/\s+/g, ' ').trim()
  const normalizedAuthor = author.trim() || '用户摘录'
  if (!normalizedText) return settingsCache
  const exists = settingsCache.quotes.some(quote => (
    quote.text.trim() === normalizedText && quote.author.trim() === normalizedAuthor
  ))
  if (exists) return settingsCache
  return saveSetting('quotes', [
    { text: normalizedText, author: normalizedAuthor, isPreset: false },
    ...settingsCache.quotes,
  ])
}

export function getBooks(): Book[] {
  return [...booksCache]
}

export function getAIUsageRecords(): AIUsageRecord[] {
  return [...aiUsageCache]
}

export function getBookLists(): BookList[] {
  return cloneForStorage(bookListsCache)
}

export function getBookRelations(): BookRelation[] {
  return cloneForStorage(bookRelationsCache)
}

function queueCloudOrganizationChange(kind: 'list' | 'relation', record: BookList | BookRelation, deleted = false): void {
  const body = JSON.stringify(deleted ? { kind, id: record.id } : { kind, record })
  const scope = `cloud-organization:${kind}:${record.id}`
  cloudWriteQueue = cloudWriteQueue.then(async () => {
    const response = await fetchWithRetry('/api/account/book-organization/', {
      method: deleted ? 'DELETE' : 'PUT', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body,
    })
    if (!response.ok) throw await toCloudPersistenceError(response, '书单或书籍关系保存失败。')
    clearPersistenceErrors(scope)
  }).catch(error => {
    reportPersistenceError(scope, error)
    logger.error('Failed to persist book organization:', error)
  })
}

function persistBookOrganization(previous: BookOrganizationData): void {
  const snapshot: BookOrganizationData = cloneForStorage({
    lists: bookListsCache,
    relations: bookRelationsCache
  })
  if (cloudMode) {
    // Only send records changed by this action; another tab may have newer records.
    for (const [kind, before, after] of [
      ['list', previous.lists, snapshot.lists],
      ['relation', previous.relations, snapshot.relations],
    ] as const) {
      const beforeById = new Map<string, BookList | BookRelation>(before.map(record => [record.id, record]))
      const afterIds = new Set(after.map(record => record.id))
      for (const record of before) if (!afterIds.has(record.id)) queueCloudOrganizationChange(kind, record, true)
      for (const record of after) {
        if (JSON.stringify(beforeById.get(record.id)) !== JSON.stringify(record)) queueCloudOrganizationChange(kind, record)
      }
    }
    return
  }
  bookOrganizationWriteQueue = bookOrganizationWriteQueue
    .then(
      async () => { await saveIndexedDBBookOrganization(snapshot); clearPersistenceErrors('book-organization') },
      async () => { await saveIndexedDBBookOrganization(snapshot); clearPersistenceErrors('book-organization') }
    )
    .catch(error => {
      reportPersistenceError('book-organization', error)
      logger.error('Failed to persist book lists and relations:', error)
    })
}

export function replaceBookOrganization(lists: BookList[], relations: BookRelation[]): void {
  const previous = { lists: bookListsCache, relations: bookRelationsCache }
  const bookIds = new Set(booksCache.map(book => book.id))
  const normalizedLists = normalizeBookLists(lists, bookIds)
  const normalizedRelations = normalizeBookRelations(relations, bookIds)
  if (!normalizedLists.valid) throw new Error(normalizedLists.error)
  if (!normalizedRelations.valid) throw new Error(normalizedRelations.error)
  bookListsCache = normalizedLists.data
  bookRelationsCache = normalizedRelations.data
  persistBookOrganization(previous)
}

export function createBookList(name: string, description?: string): BookList {
  const now = Date.now()
  const list: BookList = {
    id: createLocalId(),
    name: name.trim(),
    ...(description?.trim() ? { description: description.trim() } : {}),
    bookIds: [],
    createdAt: now,
    updatedAt: now
  }
  replaceBookOrganization([...bookListsCache, list], bookRelationsCache)
  return cloneForStorage(list)
}

export function updateBookList(listId: string, updates: Pick<Partial<BookList>, 'name' | 'description'>): BookList {
  const existing = bookListsCache.find(list => list.id === listId)
  if (!existing) throw new Error(`BOOK_LIST_NOT_FOUND:${listId}`)
  const updated: BookList = {
    ...existing,
    ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
    ...(Object.hasOwn(updates, 'description') ? { description: updates.description?.trim() || undefined } : {}),
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1)
  }
  replaceBookOrganization(bookListsCache.map(list => list.id === listId ? updated : list), bookRelationsCache)
  return cloneForStorage(updated)
}

export function deleteBookList(listId: string): void {
  if (!bookListsCache.some(list => list.id === listId)) throw new Error(`BOOK_LIST_NOT_FOUND:${listId}`)
  replaceBookOrganization(bookListsCache.filter(list => list.id !== listId), bookRelationsCache)
}

export function setBookListMembership(listId: string, bookId: string, included: boolean): void {
  if (!booksCache.some(book => book.id === bookId)) throw new Error(`BOOK_NOT_FOUND:${bookId}`)
  const list = bookListsCache.find(item => item.id === listId)
  if (!list) throw new Error(`BOOK_LIST_NOT_FOUND:${listId}`)
  const bookIds = included
    ? Array.from(new Set([...list.bookIds, bookId]))
    : list.bookIds.filter(id => id !== bookId)
  const updated = { ...list, bookIds, updatedAt: Date.now() }
  replaceBookOrganization(bookListsCache.map(item => item.id === listId ? updated : item), bookRelationsCache)
}

export function addBookRelation(fromBookId: string, toBookId: string, type: BookRelationType, note?: string): BookRelation {
  if (fromBookId === toBookId) throw new Error('BOOK_RELATION_SELF_REFERENCE')
  if (!booksCache.some(book => book.id === fromBookId) || !booksCache.some(book => book.id === toBookId)) {
    throw new Error('BOOK_RELATION_BOOK_NOT_FOUND')
  }
  const identity = getBookRelationIdentity(fromBookId, toBookId, type)
  if (bookRelationsCache.some(relation =>
    getBookRelationIdentity(relation.fromBookId, relation.toBookId, relation.type) === identity
  )) throw new Error('BOOK_RELATION_EXISTS')

  const relation: BookRelation = {
    id: createLocalId(),
    fromBookId,
    toBookId,
    type,
    ...(note?.trim() ? { note: note.trim() } : {}),
    createdAt: Date.now()
  }
  replaceBookOrganization(bookListsCache, [...bookRelationsCache, relation])
  return cloneForStorage(relation)
}

export function deleteBookRelation(relationId: string): void {
  if (!bookRelationsCache.some(relation => relation.id === relationId)) {
    throw new Error(`BOOK_RELATION_NOT_FOUND:${relationId}`)
  }
  replaceBookOrganization(bookListsCache, bookRelationsCache.filter(relation => relation.id !== relationId))
}

export function getBookOrganizationSnapshot(bookId: string): BookOrganizationSnapshot {
  return {
    listIds: bookListsCache.filter(list => list.bookIds.includes(bookId)).map(list => list.id),
    relations: cloneForStorage(bookRelationsCache.filter(relation =>
      relation.fromBookId === bookId || relation.toBookId === bookId
    ))
  }
}

export function restoreBookOrganizationSnapshot(bookId: string, snapshot: BookOrganizationSnapshot): void {
  const existingBookIds = new Set(booksCache.map(book => book.id))
  const listIds = new Set(snapshot.listIds)
  const lists = bookListsCache.map(list => listIds.has(list.id)
    ? { ...list, bookIds: Array.from(new Set([...list.bookIds, bookId])), updatedAt: Date.now() }
    : list)
  const relations = [
    ...bookRelationsCache,
    ...snapshot.relations.filter(relation =>
      existingBookIds.has(relation.fromBookId) &&
      existingBookIds.has(relation.toBookId) &&
      !bookRelationsCache.some(existing =>
        existing.id === relation.id ||
        getBookRelationIdentity(existing.fromBookId, existing.toBookId, existing.type) ===
          getBookRelationIdentity(relation.fromBookId, relation.toBookId, relation.type)
      )
    )
  ]
  replaceBookOrganization(lists, relations)
}

export function getAIUsageSummary(): AIUsageSummary {
  return summarizeAIUsage(aiUsageCache)
}

export function subscribeToAIUsage(listener: () => void): () => void {
  aiUsageListeners.add(listener)
  return () => aiUsageListeners.delete(listener)
}

export function addAIUsageRecord(record: Omit<AIUsageRecord, 'id'>): AIUsageRecord {
  const savedRecord: AIUsageRecord = { ...record, id: createLocalId() }
  aiUsageCache = [...aiUsageCache, savedRecord].slice(-MAX_AI_USAGE_RECORDS)
  const snapshot = cloneForStorage(aiUsageCache)
  if (cloudMode) {
    const body = JSON.stringify({ record: savedRecord })
    const scope = `cloud-ai-usage:${savedRecord.id}`
    cloudWriteQueue = cloudWriteQueue.then(async () => {
      const response = await fetchWithRetry('/api/account/ai-usage/', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body,
      })
      if (!response.ok) throw await toCloudPersistenceError(response, 'AI 用量保存失败。')
      clearPersistenceErrors(scope)
    }).catch(error => {
      reportPersistenceError(scope, error)
      logger.error('Failed to persist AI usage:', error)
    })
  } else aiUsageWriteQueue = aiUsageWriteQueue
    .then(
      async () => { await saveIndexedDBAIUsageRecords(snapshot); clearPersistenceErrors('ai-usage') },
      async () => { await saveIndexedDBAIUsageRecords(snapshot); clearPersistenceErrors('ai-usage') }
    )
    .catch(error => {
      reportPersistenceError('ai-usage', error)
      logger.error('Failed to persist AI usage records to IndexedDB:', error)
    })
  aiUsageListeners.forEach(listener => listener())
  return savedRecord
}

export function replaceAIUsageRecords(records: AIUsageRecord[]): void {
  aiUsageCache = records.slice(-MAX_AI_USAGE_RECORDS)
  const snapshot = cloneForStorage(aiUsageCache)
  if (cloudMode) {
    queueCloudSnapshot()
  } else aiUsageWriteQueue = aiUsageWriteQueue
    .then(() => saveIndexedDBAIUsageRecords(snapshot), () => saveIndexedDBAIUsageRecords(snapshot))
    .catch(error => {
      reportPersistenceError('ai-usage', error)
      logger.error('Failed to replace AI usage records in IndexedDB:', error)
    })
  aiUsageListeners.forEach(listener => listener())
}

export function saveBooks(books: Book[]): void {
  const previousBooks = new Map(booksCache.map(book => [book.id, book]))
  setBooksCache(books.map(normalizeBookLearningState))
  const snapshot = cloneForStorage(booksCache)
  if (cloudMode) {
    for (const book of snapshot.filter(book => !book.isSample && book.id !== SAMPLE_BOOK_ID)) {
      const previous = previousBooks.get(book.id)
      queueCloudBookUpsert(book, previous ? { expectedUpdatedAt: previous.updatedAt, baseBook: previous } : undefined)
    }
    queueCloudSnapshot()
    return
  }
  booksWriteQueue = booksWriteQueue
    .then(
      async () => { await saveIndexedDBBooks(snapshot); clearPersistenceErrors('books') },
      async () => { await saveIndexedDBBooks(snapshot); clearPersistenceErrors('books') }
    )
    .catch(error => {
      reportPersistenceError('books', error)
      logger.error('Failed to persist books to IndexedDB:', error)
    })
}

function persistBook(book: Book): void {
  const snapshot = cloneForStorage(book)
  if (cloudMode) {
    queueCloudBookUpsert(snapshot)
    return
  }
  booksWriteQueue = booksWriteQueue
    .then(
      async () => { await saveIndexedDBBook(snapshot); clearPersistenceErrors('books') },
      async () => { await saveIndexedDBBook(snapshot); clearPersistenceErrors('books') }
    )
    .catch(error => {
      reportPersistenceError('books', error)
      logger.error('Failed to persist book to IndexedDB:', error)
    })
}

function persistExistingBook(book: Book, expectedUpdatedAt: number, metadataOnly = false, baseBook?: Book): void {
  const snapshot = cloneForStorage(book)
  if (cloudMode) {
    if (metadataOnly) {
      const { id, name, author, cover, description, tags, status, currentPhase, bestScore, createdAt, updatedAt } = snapshot
      queueCloudBookUpsert({
        id, name, author, cover, description, tags, status, currentPhase, bestScore, createdAt, updatedAt,
        _summaryOnly: true, responses: {}, noteRecords: [], practiceRecords: [], qaPracticeRecords: [],
      }, { expectedUpdatedAt, baseBook })
    } else queueCloudBookUpsert(snapshot, { expectedUpdatedAt, baseBook })
    return
  }
  booksWriteQueue = booksWriteQueue
    .then(
      async () => { await saveExistingIndexedDBBook(snapshot, expectedUpdatedAt); clearPersistenceErrors('books') },
      async () => { await saveExistingIndexedDBBook(snapshot, expectedUpdatedAt); clearPersistenceErrors('books') }
    )
    .catch(error => {
      reportPersistenceError('books', error)
      logger.error('Failed to update existing book in IndexedDB:', error)
    })
}

function persistRestoredBook(book: Book): void {
  const snapshot = cloneForStorage(book)
  if (cloudMode) {
    queueCloudBookRestore(book.id)
    return
  }
  booksWriteQueue = booksWriteQueue
    .then(
      async () => { await restoreDeletedIndexedDBBook(snapshot); clearPersistenceErrors('books') },
      async () => { await restoreDeletedIndexedDBBook(snapshot); clearPersistenceErrors('books') }
    )
    .catch(error => {
      reportPersistenceError('books', error)
      logger.error('Failed to restore deleted book in IndexedDB:', error)
    })
}

function persistBookDeletion(id: string, expectedUpdatedAt: number): void {
  if (cloudMode) {
    queueCloudBookDeletion(id)
    return
  }
  booksWriteQueue = booksWriteQueue
    .then(
      async () => { await deleteExistingIndexedDBBook(id, expectedUpdatedAt); clearPersistenceErrors('books') },
      async () => { await deleteExistingIndexedDBBook(id, expectedUpdatedAt); clearPersistenceErrors('books') }
    )
    .catch(error => {
      reportPersistenceError('books', error)
      logger.error('Failed to delete book from IndexedDB:', error)
    })
}

export async function flushPendingStoreWrites(): Promise<void> {
  await drainCloudWrites()
  await Promise.all([settingsWriteQueue, booksWriteQueue, aiUsageWriteQueue, bookOrganizationWriteQueue, cloudSettingsWriteQueue])
  if (persistenceErrors.length === 0) return

  const [entry] = persistenceErrors.splice(0, persistenceErrors.length)
  const error = entry?.error
  throw error instanceof Error ? error : new Error('Failed to persist local data')
}

/** Wait only for settings persistence so quick preference changes are not held
 * up by book, assistant, or analytics writes queued at the same time. */
export async function flushPendingSettingsWrites(): Promise<void> {
  await Promise.all([settingsWriteQueue, cloudSettingsWriteQueue])
  if (persistenceErrors.length === 0) return

  const [entry] = persistenceErrors.splice(0, persistenceErrors.length)
  const error = entry?.error
  throw error instanceof Error ? error : new Error('Failed to persist settings')
}

export function addBook(
  name: string,
  author?: string,
  cover?: string,
  description?: string,
  tags?: BookTag[],
  documentContent?: string,
  chapters?: BookChapter[],
  initialNoteRecords: NoteRecord[] = []
): Book {
  const now = Date.now()
  const newBook: Book = {
    id: createLocalId(),
    name,
    author,
    cover,
    description,
    tags,
    documentContent,
    chapters,
    status: 'unread',
    currentPhase: 0,
    noteRecords: initialNoteRecords,
    responses: {},
    practiceRecords: [],
    qaPracticeRecords: [],
    bestScore: 0,
    createdAt: now,
    updatedAt: now
  }
  setBooksCache([newBook, ...booksCache])
  persistBook(newBook)
  return newBook
}

// 获取所有书籍的标签（去重）
export function getAllTags(): BookTag[] {
  const books = getBooks()
  const tagMap = new Map<string, BookTag>()
  
  books.forEach(book => {
    book.tags?.forEach(tag => {
      const key = `${tag.category}:${tag.name}`
      if (!tagMap.has(key)) {
        tagMap.set(key, tag)
      }
    })
  })
  
  return Array.from(tagMap.values())
}

// 获取所有分类
export function getAllCategories(): string[] {
  const tags = getAllTags()
  const categories = new Set<string>()
  tags.forEach(tag => categories.add(tag.category))
  return Array.from(categories)
}

export function updateBook(id: string, updates: Partial<Book>): void {
  const existingBook = booksCache.find(book => book.id === id)
  if (!existingBook) {
    logger.error('❌ updateBook: 找不到书籍', id)
    throw new Error(`BOOK_NOT_FOUND:${id}`)
  }
  if (existingBook._summaryOnly && Object.keys(updates).some(key =>
    !['name', 'author', 'cover', 'description', 'tags'].includes(key)
  )) throw new Error('书籍详情尚未读取，请重新打开书籍后重试。')

  logger.debug('🔄 updateBook:', { id, updates, oldStatus: existingBook.status })
  const metadataUpdates = { ...updates }
  for (const key of ['author', 'cover', 'description'] as const) {
    if (Object.hasOwn(updates, key)) metadataUpdates[key] = updates[key] ?? ''
  }
  if (Object.hasOwn(updates, 'tags')) metadataUpdates.tags = updates.tags ?? []
  const updatedBook = normalizeBookLearningState({
    ...existingBook, ...metadataUpdates, updatedAt: Math.max(Date.now(), existingBook.updatedAt + 1),
  })
  setBooksCache(booksCache.map(book => book.id === id ? updatedBook : book))
  persistExistingBook(updatedBook, existingBook.updatedAt, Object.keys(updates).every(key =>
    ['name', 'author', 'cover', 'description', 'tags'].includes(key)
  ), existingBook)
  logger.debug('🔄 updateBook 完成，新状态:', updatedBook.status)
}

export function deleteBook(id: string): void {
  const previousOrganization = { lists: bookListsCache, relations: bookRelationsCache }
  const existingBook = booksCache.find(book => book.id === id)
  if (!existingBook) throw new Error(`BOOK_NOT_FOUND:${id}`)
  setBooksCache(booksCache.filter(book => book.id !== id))
  persistBookDeletion(id, existingBook.updatedAt)
  bookListsCache = bookListsCache.map(list => ({
    ...list,
    bookIds: list.bookIds.filter(bookId => bookId !== id),
    ...(list.bookIds.includes(id) ? { updatedAt: Date.now() } : {})
  }))
  bookRelationsCache = bookRelationsCache.filter(relation => relation.fromBookId !== id && relation.toBookId !== id)
  // The cloud delete transaction already removes memberships and relations.
  if (!cloudMode) persistBookOrganization(previousOrganization)
}

export function restoreBook(book: Book): void {
  const restoredBook = normalizeBookLearningState(cloneForStorage(book))
  if (booksCache.some(existing => existing.id === restoredBook.id)) {
    throw new Error(`BOOK_ALREADY_EXISTS:${restoredBook.id}`)
  }
  setBooksCache([restoredBook, ...booksCache])
  persistRestoredBook(restoredBook)
}

/** Reset in-memory state after the browser database has been deleted. */
export function resetStoreCache(): void {
  storeEpoch += 1
  if (cloudSnapshotTimer !== null) clearTimeout(cloudSnapshotTimer)
  cloudSnapshotTimer = null
  cloudSnapshotPending = false
  settingsCache = { ...DEFAULT_SETTINGS }
  setBooksCache([])
  aiUsageCache = []
  bookListsCache = []
  bookRelationsCache = []
  initializationPromise = null
  initializationIdentity = null
  settingsWriteQueue = Promise.resolve()
  booksWriteQueue = Promise.resolve()
  aiUsageWriteQueue = Promise.resolve()
  bookOrganizationWriteQueue = Promise.resolve()
  cloudWriteQueue = Promise.resolve()
  cloudSettingsWriteQueue = Promise.resolve()
  cloudSnapshotQueued = false
  cloudMode = false
  persistenceErrors = []
}

export function getBook(id: string): Book | undefined {
  return getBooks().find(b => b.id === id)
}

export async function reloadBookFromPersistence(id: string): Promise<Book | undefined> {
  if (cloudMode) {
    await drainCloudWrites()
    const beforeRead = booksCache.find(book => book.id === id)
    const response = await fetch(`/api/account/books/${encodeURIComponent(id)}/`, { credentials: 'include', cache: 'no-store' })
    if (!response.ok) throw new Error('无法读取书籍。')
    const payload = await response.json() as { book?: unknown }
    const normalized = normalizeImportData({
      version: DATA_VERSION,
      exportDate: Date.now(),
      settings: {},
      books: [payload.book],
      aiUsageRecords: [],
      bookLists: [],
      bookRelations: [],
      assistantSessions: [],
      assistantMemories: [],
    })
    if (!normalized.valid) throw new Error(normalized.error)
    const [remoteBook] = normalized.data.books
    if (!remoteBook || remoteBook.id === SAMPLE_BOOK_ID || remoteBook.isSample) return undefined
    if (remoteBook._summaryOnly) throw new Error('尚未读取到完整书籍详情，请重试。')
    const cachedBook = booksCache.find(book => book.id === id)
    if (cachedBook !== beforeRead) return cachedBook
    const normalizedBook = normalizeBookLearningState(remoteBook)
    setBooksCache(booksCache.some(book => book.id === id)
      ? booksCache.map(book => book.id === id ? normalizedBook : book)
      : [normalizedBook, ...booksCache])
    return normalizedBook
  }
  await booksWriteQueue
  const storedBook = await getIndexedDBBook(id)

  if (!storedBook) {
    setBooksCache(booksCache.filter(book => book.id !== id))
    return undefined
  }

  const normalizedBook = normalizeBookLearningState(storedBook)
  setBooksCache(booksCache.map(book => book.id === id ? normalizedBook : book))
  if (!booksCache.some(book => book.id === id)) {
    setBooksCache([normalizedBook, ...booksCache])
  }
  return normalizedBook
}

export async function reloadBooksFromPersistence(): Promise<Book[]> {
  if (cloudMode) {
    await drainCloudWrites()
    const beforeRead = booksCache
    const response = await fetch('/api/account/data/?format=core', { credentials: 'include', cache: 'no-store' })
    if (!response.ok) throw new Error('无法读取个人书架。')
    const normalized = normalizeImportData(await response.json())
    if (!normalized.valid) throw new Error(normalized.error)
    const remote = normalized.data.books.filter(book => !book.isSample && book.id !== SAMPLE_BOOK_ID).map(normalizeBookLearningState)
    if (booksCache === beforeRead) setBooksCache(remote.length > 0 ? remote : [createSampleBook()])
    return getBooks()
  }
  await booksWriteQueue
  const storedBooks = await getIndexedDBBooks()
  setBooksCache((Array.isArray(storedBooks) ? storedBooks : []).map(normalizeBookLearningState))
  return getBooks()
}

export async function reloadBookOrganizationFromPersistence(): Promise<BookOrganizationData> {
  if (cloudMode) {
    await drainCloudWrites()
    const beforeLists = bookListsCache
    const beforeRelations = bookRelationsCache
    const response = await fetch('/api/account/data/?format=core', { credentials: 'include', cache: 'no-store' })
    if (!response.ok) throw new Error('无法读取书单。')
    const normalized = normalizeImportData(await response.json())
    if (!normalized.valid) throw new Error(normalized.error)
    const bookIds = new Set(booksCache.map(book => book.id))
    const lists = normalizeBookLists(normalized.data.bookLists, bookIds)
    const relations = normalizeBookRelations(normalized.data.bookRelations, bookIds)
    if (!lists.valid) throw new Error(lists.error)
    if (!relations.valid) throw new Error(relations.error)
    if (beforeLists === bookListsCache && beforeRelations === bookRelationsCache) {
      bookListsCache = lists.data
      bookRelationsCache = relations.data
    }
    return cloneForStorage({ lists: bookListsCache, relations: bookRelationsCache })
  }
  await bookOrganizationWriteQueue
  const stored = await getIndexedDBBookOrganization()
  const bookIds = new Set(booksCache.map(book => book.id))
  const lists = normalizeBookLists(stored.lists, bookIds)
  if (!lists.valid) throw new Error(lists.error)
  const relations = normalizeBookRelations(stored.relations, bookIds)
  if (!relations.valid) throw new Error(relations.error)
  bookListsCache = lists.data
  bookRelationsCache = relations.data
  return cloneForStorage({ lists: bookListsCache, relations: bookRelationsCache })
}

function replaceBookInCache(book: Book): void {
  const existingBook = booksCache.find(existing => existing.id === book.id)
  if (!existingBook) throw new Error(`BOOK_NOT_FOUND:${book.id}`)
  if (existingBook._summaryOnly) throw new Error('书籍详情尚未读取，请重新打开书籍后重试。')
  const normalizedBook = normalizeBookLearningState({ ...book, updatedAt: Math.max(book.updatedAt, existingBook.updatedAt + 1) })
  setBooksCache(booksCache.map(existing => existing.id === book.id ? normalizedBook : existing))
  persistExistingBook(normalizedBook, existingBook.updatedAt, false, existingBook)
}


export function addPracticeRecord(
  bookId: string,
  record: Omit<PracticeRecord, 'id' | 'bookId' | 'createdAt'> & { sessionId: string }
): PracticeRecord {
  const book = getBook(bookId)
  if (!book) throw new Error('Book not found')
  
  const newRecord: PracticeRecord = {
    ...record,
    passed: validScore(record.scores.overall) >= 60,
    id: createLocalId(),
    bookId,
    createdAt: Date.now()
  }
  
  const updatedBook = {
    ...book,
    practiceRecords: [...(book.practiceRecords || []), newRecord],
    updatedAt: Date.now()
  }
  updatedBook.bestScore = calculateFinalScore(updatedBook)
  replaceBookInCache(updatedBook)
  
  return newRecord
}

export function deletePracticeRecord(bookId: string, recordId: string): void {
  const book = getBook(bookId)
  if (!book) throw new Error(`BOOK_NOT_FOUND:${bookId}`)
  if (!book.practiceRecords?.some(record => record.id === recordId)) {
    throw new Error(`PRACTICE_RECORD_NOT_FOUND:${recordId}`)
  }

  const updatedBook = {
    ...book,
    practiceRecords: book.practiceRecords.filter(record => record.id !== recordId),
    updatedAt: Date.now()
  }
  updatedBook.bestScore = calculateFinalScore(updatedBook)
  replaceBookInCache(updatedBook)
  
}

// 问答实践相关函数
export function getQAPracticeRecords(bookId: string): QAPracticeRecord[] {
  const book = getBook(bookId)
  return book?.qaPracticeRecords || []
}

export function addQAPracticeRecord(
  bookId: string,
  record: Omit<QAPracticeRecord, 'id' | 'bookId' | 'createdAt' | 'updatedAt'> & { sessionId: string }
): QAPracticeRecord {
  const book = getBook(bookId)
  if (!book) throw new Error('Book not found')
  
  const newRecord: QAPracticeRecord = {
    ...record,
    id: createLocalId(),
    bookId,
    allPassed: isQAPracticeRecordComplete(record.questions),
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  
  const updatedBook = {
    ...book,
    qaPracticeRecords: [...(book.qaPracticeRecords || []), newRecord],
    updatedAt: Date.now()
  }
  updatedBook.bestScore = calculateFinalScore(updatedBook)
  replaceBookInCache(updatedBook)
  
  return newRecord
}

export function updateQAPracticeRecord(bookId: string, recordId: string, updates: Partial<QAPracticeRecord>): void {
  const book = getBook(bookId)
  if (!book) throw new Error(`BOOK_NOT_FOUND:${bookId}`)
  if (!book.qaPracticeRecords) throw new Error(`QA_RECORD_NOT_FOUND:${recordId}`)
  
  const index = book.qaPracticeRecords.findIndex(r => r.id === recordId)
  if (index === -1) throw new Error(`QA_RECORD_NOT_FOUND:${recordId}`)

  const qaPracticeRecords = book.qaPracticeRecords.map((record, recordIndex) => {
    if (recordIndex !== index) return record
    const updatedRecord = { ...record, ...updates, sessionId: record.sessionId, updatedAt: Date.now() }
    return {
      ...updatedRecord,
      allPassed: isQAPracticeRecordComplete(updatedRecord.questions)
    }
  })
  const updatedBook = { ...book, qaPracticeRecords, updatedAt: Date.now() }
  updatedBook.bestScore = calculateFinalScore(updatedBook)
  replaceBookInCache(updatedBook)
}

export function deleteQAPracticeRecord(bookId: string, recordId: string): void {
  const book = getBook(bookId)
  if (!book) throw new Error(`BOOK_NOT_FOUND:${bookId}`)
  if (!book.qaPracticeRecords?.some(record => record.id === recordId)) {
    throw new Error(`QA_RECORD_NOT_FOUND:${recordId}`)
  }

  const updatedBook = {
    ...book,
    qaPracticeRecords: book.qaPracticeRecords.filter(record => record.id !== recordId),
    updatedAt: Date.now()
  }
  updatedBook.bestScore = calculateFinalScore(updatedBook)
  replaceBookInCache(updatedBook)
  
}

// 检查是否完成所有费曼实践（教学+问答）
export function isQAPracticeRecordComplete(recordOrQuestions: QAPracticeRecord | PersonaQuestion[]): boolean {
  const questions = Array.isArray(recordOrQuestions) ? recordOrQuestions : recordOrQuestions.questions
  return questions.length === 3 && questions.every(question =>
    typeof question.score === 'number' &&
    Number.isFinite(question.score) &&
    question.score >= 60 &&
    question.score <= 100
  )
}

// 计算书籍的最终总分
export function calculateFinalScore(book: Book): number {
  if (!book) return 0
  const legacySessionId = legacyLearningSessionId(book.id)
  const teachingScores = new Map<string, number>()

  for (const record of book.practiceRecords || []) {
    const score = validScore(record.scores?.overall)
    if (score < 60) continue
    const sessionId = record.sessionId || legacySessionId
    teachingScores.set(sessionId, Math.max(teachingScores.get(sessionId) || 0, score))
  }

  let bestCombinedScore = 0
  for (const record of (book.qaPracticeRecords || []).filter(isQAPracticeRecordComplete)) {
    const sessionId = record.sessionId || legacySessionId
    const teachingScore = teachingScores.get(sessionId) || 0
    if (teachingScore < 60) continue

    const qaScore = record.questions.reduce((sum, question) => sum + validScore(question.score), 0) / record.questions.length
    if (qaScore < 60) continue
    bestCombinedScore = Math.max(bestCombinedScore, (teachingScore + qaScore) / 2)
  }

  return Math.round(bestCombinedScore)
}

// ============================================================================
// 数据导出/导入功能 (P0 修复)
// ============================================================================

// 数据版本号 - 用于数据迁移
export const DATA_VERSION = BACKUP_DATA_VERSION

// 导出数据的完整结构
export interface ExportData {
  version: number
  exportDate: number
  settings: AppSettings
  books: Book[]
  aiUsageRecords: AIUsageRecord[]
  bookLists: BookList[]
  bookRelations: BookRelation[]
  assistantSessions?: unknown[]
  assistantMemories?: unknown[]
}

function createExportData(): ExportData {
  const settings = getSettings()
  const books = getBooks()
  const aiUsageRecords = getAIUsageRecords()
  const bookLists = getBookLists()
  const bookRelations = getBookRelations()

  return {
    version: DATA_VERSION,
    exportDate: Date.now(),
    settings: {
      ...settings,
      // 导出时移除 API Key 的明文，用占位符替代
      apiKey: settings.apiKey ? '[REDACTED]' : ''
    },
    books,
    aiUsageRecords,
    bookLists,
    bookRelations
  }
}

// 导出所有数据为 JSON 字符串
export function exportAllData(): string {
  return JSON.stringify(createExportData(), null, 2)
}

export interface BackupDownloadResult {
  status: 'saved' | 'download-started'
  fileCount: number
  format: 'json' | 'multipart'
}

export interface BackupDownloadOptions {
  singleFileLimitBytes?: number
  partPayloadBytes?: number
}

const BACKUP_PART_MAGIC = 'FEYNMAN_READER_BACKUP_PART_V1'
const BACKUP_PART_HEADER_END = '\n\n'

interface BackupFileHandle {
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>
    close: () => Promise<void>
  }>
}

interface BackupDirectoryHandle {
  getFileHandle: (name: string, options: { create: true }) => Promise<BackupFileHandle>
}

interface BackupSavePickerWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName: string
    types: Array<{
      description: string
      accept: Record<string, string[]>
    }>
  }) => Promise<BackupFileHandle>
  showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<BackupDirectoryHandle>
}

function* serializeBackup(data: ExportData): Generator<string> {
  yield `{"version":${data.version},"exportDate":${data.exportDate},"settings":${JSON.stringify(data.settings)},"books":[`
  for (let index = 0; index < data.books.length; index += 1) {
    if (index > 0) yield ','
    yield JSON.stringify(data.books[index])
  }
  yield '],"aiUsageRecords":['
  for (let index = 0; index < data.aiUsageRecords.length; index += 1) {
    if (index > 0) yield ','
    yield JSON.stringify(data.aiUsageRecords[index])
  }
  yield '],"bookLists":['
  for (let index = 0; index < data.bookLists.length; index += 1) {
    if (index > 0) yield ','
    yield JSON.stringify(data.bookLists[index])
  }
  yield '],"bookRelations":['
  for (let index = 0; index < data.bookRelations.length; index += 1) {
    if (index > 0) yield ','
    yield JSON.stringify(data.bookRelations[index])
  }
  yield ']}'
}

function getSerializedBackupSize(data: ExportData, encoder: TextEncoder): number {
  let total = 0
  for (const segment of serializeBackup(data)) total += encoder.encode(segment).byteLength
  return total
}

function createSingleBackupBlob(data: ExportData): Blob {
  return new Blob([...serializeBackup(data)], { type: 'application/json' })
}

function getBackupPartHeader(backupId: string, part: number, total: number): string {
  return `${BACKUP_PART_MAGIC}\n${backupId}\n${part}\n${total}${BACKUP_PART_HEADER_END}`
}

function* createBackupPartBlobs(
  data: ExportData,
  backupId: string,
  totalParts: number,
  partPayloadBytes: number,
  encoder: TextEncoder
): Generator<{ part: number; blob: Blob }> {
  let part = 1
  let partSize = 0
  let chunks: ArrayBuffer[] = []

  for (const segment of serializeBackup(data)) {
    const encoded = encoder.encode(segment)
    let offset = 0

    while (offset < encoded.byteLength) {
      const bytesToCopy = Math.min(partPayloadBytes - partSize, encoded.byteLength - offset)
      const chunk = new Uint8Array(bytesToCopy)
      chunk.set(encoded.subarray(offset, offset + bytesToCopy))
      chunks.push(chunk.buffer)
      offset += bytesToCopy
      partSize += bytesToCopy

      if (partSize === partPayloadBytes) {
        yield {
          part,
          blob: new Blob([getBackupPartHeader(backupId, part, totalParts), ...chunks], {
            type: 'application/octet-stream'
          })
        }
        part += 1
        partSize = 0
        chunks = []
      }
    }
  }

  if (chunks.length > 0) {
    yield {
      part,
      blob: new Blob([getBackupPartHeader(backupId, part, totalParts), ...chunks], {
        type: 'application/octet-stream'
      })
    }
  }
}

async function writeBackupBlob(handle: BackupFileHandle, blob: Blob): Promise<void> {
  const writable = await handle.createWritable()
  await writable.write(blob)
  await writable.close()
}

function startBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function backupPartFileName(date: string, backupId: string, part: number, total: number): string {
  const width = Math.max(3, String(total).length)
  return `feynman-backup-${date}-${backupId}-part-${String(part).padStart(width, '0')}-of-${String(total).padStart(width, '0')}.feynman-part`
}

// 只有系统文件/目录写入完成时才确认备份成功；普通下载仍需由用户确认文件已落盘。
export async function downloadDataBackup(options: BackupDownloadOptions = {}): Promise<BackupDownloadResult> {
  const singleFileLimitBytes = Math.floor(options.singleFileLimitBytes ?? MAX_BACKUP_FILE_BYTES)
  const partPayloadBytes = Math.floor(options.partPayloadBytes ?? MAX_BACKUP_PART_PAYLOAD_BYTES)
  if (
    singleFileLimitBytes <= 0 ||
    singleFileLimitBytes > MAX_BACKUP_FILE_BYTES ||
    partPayloadBytes <= 0 ||
    partPayloadBytes > MAX_BACKUP_FILE_BYTES
  ) {
    throw new Error('备份分卷参数无效')
  }

  let data = createExportData()
  if (cloudMode) {
    await flushPendingStoreWrites()
    const response = await fetch('/api/account/data/?format=full', { credentials: 'include', cache: 'no-store' })
    if (!response.ok) throw new Error('无法读取学习数据，导出已取消。')
    const normalized = normalizeImportData(await response.json())
    if (!normalized.valid) throw new Error(normalized.error)
    data = normalized.data
  }
  const encoder = new TextEncoder()
  const payloadBytes = getSerializedBackupSize(data, encoder)
  const date = new Date(data.exportDate).toISOString().split('T')[0]
  const pickerWindow = window as BackupSavePickerWindow

  if (payloadBytes <= singleFileLimitBytes) {
    const blob = createSingleBackupBlob(data)
    const fileName = `feynman-backup-${date}.json`
    const picker = pickerWindow.showSaveFilePicker

    if (typeof picker === 'function') {
      const handle = await picker.call(window, {
        suggestedName: fileName,
        types: [{
          description: 'Feynman Reader backup',
          accept: { 'application/json': ['.json'] }
        }]
      })
      await writeBackupBlob(handle, blob)
      return { status: 'saved', fileCount: 1, format: 'json' }
    }

    startBrowserDownload(blob, fileName)
    return { status: 'download-started', fileCount: 1, format: 'json' }
  }

  const totalParts = Math.ceil(payloadBytes / partPayloadBytes)
  if (totalParts > MAX_BACKUP_PARTS) {
    throw new Error(`备份数据过大，分卷数量超过 ${MAX_BACKUP_PARTS} 个`)
  }

  const backupId = createLocalId()
  const directoryPicker = pickerWindow.showDirectoryPicker
  if (typeof directoryPicker === 'function') {
    const directory = await directoryPicker.call(window, { mode: 'readwrite' })
    for (const { part, blob } of createBackupPartBlobs(data, backupId, totalParts, partPayloadBytes, encoder)) {
      const fileName = backupPartFileName(date, backupId, part, totalParts)
      const handle = await directory.getFileHandle(fileName, { create: true })
      await writeBackupBlob(handle, blob)
    }
    return { status: 'saved', fileCount: totalParts, format: 'multipart' }
  }

  for (const { part, blob } of createBackupPartBlobs(data, backupId, totalParts, partPayloadBytes, encoder)) {
    startBrowserDownload(blob, backupPartFileName(date, backupId, part, totalParts))
  }
  return { status: 'download-started', fileCount: totalParts, format: 'multipart' }
}

// 导入数据（仅验证，不应用）
export function previewImportData(jsonString: string): { valid: boolean; data?: ExportData; error?: string } {
  try {
    const data = JSON.parse(jsonString)
    const result = normalizeImportData(data)
    if (!result.valid) {
      return { valid: false, error: result.error }
    }
    return { valid: true, data: result.data }
  } catch {
    return { valid: false, error: 'JSON 解析失败' }
  }
}

interface BackupPartMetadata {
  backupId: string
  part: number
  total: number
  headerBytes: number
  file: File
}

function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()

  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error || new Error('无法读取备份文件'))
    reader.readAsArrayBuffer(blob)
  })
}

async function readBackupPartMetadata(file: File): Promise<BackupPartMetadata | null> {
  const prefixBuffer = await readBlobAsArrayBuffer(file.slice(0, 1024))
  const prefix = new TextDecoder().decode(prefixBuffer)
  if (!prefix.startsWith(`${BACKUP_PART_MAGIC}\n`)) return null

  const headerEnd = prefix.indexOf(BACKUP_PART_HEADER_END)
  if (headerEnd < 0) throw new Error(`分卷文件头无效：${file.name}`)

  const header = prefix.slice(0, headerEnd)
  const [magic, backupId, partText, totalText] = header.split('\n')
  const part = Number(partText)
  const total = Number(totalText)
  if (
    magic !== BACKUP_PART_MAGIC ||
    !/^[A-Za-z0-9._-]{1,128}$/.test(backupId) ||
    !Number.isInteger(part) ||
    !Number.isInteger(total) ||
    part < 1 ||
    total < 1 ||
    part > total ||
    total > MAX_BACKUP_PARTS
  ) {
    throw new Error(`分卷文件头无效：${file.name}`)
  }

  return {
    backupId,
    part,
    total,
    headerBytes: new TextEncoder().encode(prefix.slice(0, headerEnd + BACKUP_PART_HEADER_END.length)).byteLength,
    file
  }
}

export async function previewImportBackupFiles(
  files: readonly File[]
): Promise<{ valid: boolean; data?: ExportData; error?: string }> {
  try {
    if (files.length === 0) return { valid: false, error: '请选择备份文件' }
    if (files.length > MAX_BACKUP_PARTS) {
      return { valid: false, error: `备份分卷不能超过 ${MAX_BACKUP_PARTS} 个` }
    }

    const firstPart = await readBackupPartMetadata(files[0])
    if (!firstPart) {
      if (files.length !== 1) return { valid: false, error: '多个文件必须是同一组 .feynman-part 分卷' }
      if (files[0].size > MAX_BACKUP_FILE_BYTES) {
        return { valid: false, error: `单个 JSON 备份不能超过 ${MAX_BACKUP_FILE_BYTES / 1024 / 1024} MB` }
      }
      const content = new TextDecoder().decode(await readBlobAsArrayBuffer(files[0]))
      return previewImportData(content)
    }

    const parts: BackupPartMetadata[] = [firstPart]
    for (let index = 1; index < files.length; index += 1) {
      const metadata = await readBackupPartMetadata(files[index])
      if (!metadata) return { valid: false, error: '不能混合选择 JSON 备份和分卷备份' }
      parts.push(metadata)
    }

    if (parts.some(part => part.file.size > MAX_BACKUP_FILE_BYTES)) {
      return { valid: false, error: `单个备份分卷不能超过 ${MAX_BACKUP_FILE_BYTES / 1024 / 1024} MB` }
    }
    if (parts.some(part => part.backupId !== firstPart.backupId || part.total !== firstPart.total)) {
      return { valid: false, error: '所选文件不属于同一组备份分卷' }
    }
    if (files.length !== firstPart.total) {
      return { valid: false, error: `备份分卷不完整：应选择 ${firstPart.total} 个，实际选择 ${files.length} 个` }
    }

    parts.sort((left, right) => left.part - right.part)
    if (parts.some((part, index) => part.part !== index + 1)) {
      return { valid: false, error: '备份分卷存在重复或缺失' }
    }

    const decoder = new TextDecoder()
    const jsonSegments: string[] = []
    for (const part of parts) {
      const bytes = new Uint8Array(await readBlobAsArrayBuffer(part.file))
      jsonSegments.push(decoder.decode(bytes.subarray(part.headerBytes), { stream: true }))
    }
    jsonSegments.push(decoder.decode())
    return previewImportData(jsonSegments.join(''))
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : '无法读取备份文件'
    }
  }
}

// 应用导入的数据
export function applyImportData(input: unknown, options: {
  importSettings?: boolean
  importBooks?: boolean
  mergeBooks?: boolean  // true = 合并，false = 覆盖
}): void {
  const normalized = normalizeImportData(input)
  if (!normalized.valid) throw new Error(normalized.error)
  const data = normalized.data

  const {
    importSettings = true,
    importBooks = true,
    mergeBooks = true
  } = options

  // 导入设置
  if (importSettings && data.settings) {
    const currentSettings = getSettings()
    const importedSettings = data.settings
    saveSettings({
      ...currentSettings,
      language: importedSettings.language === 'zh' || importedSettings.language === 'en'
        ? importedSettings.language
        : currentSettings.language,
      theme: importedSettings.theme === 'dark' || importedSettings.theme === 'light'
        ? importedSettings.theme
        : currentSettings.theme,
      hideApiKeyAlert: currentSettings.hideApiKeyAlert,
      aiDataConsent: currentSettings.aiDataConsent,
      quotes: Array.isArray(importedSettings.quotes)
        ? importedSettings.quotes
        : currentSettings.quotes,
      quotesInitialized: typeof importedSettings.quotesInitialized === 'boolean'
        ? importedSettings.quotesInitialized
        : currentSettings.quotesInitialized,
      apiKey: currentSettings.apiKey
    })
  }

  // 导入书籍
  if (importBooks) {
    if (mergeBooks) {
      // 合并模式：保留现有的书，只添加新书
      const existingBooks = getBooks()
      const existingIds = new Set(existingBooks.map(b => b.id))

      // 只添加不存在的书
      const newBooks = data.books.filter(b => !existingIds.has(b.id))
      saveBooks([...newBooks, ...existingBooks])
      const existingUsage = getAIUsageRecords()
      const existingUsageIds = new Set(existingUsage.map(record => record.id))
      replaceAIUsageRecords([
        ...data.aiUsageRecords.filter(record => !existingUsageIds.has(record.id)),
        ...existingUsage
      ])
      const existingLists = getBookLists()
      const existingListIds = new Set(existingLists.map(list => list.id))
      const existingRelations = getBookRelations()
      const existingRelationIds = new Set(existingRelations.map(relation => relation.id))
      replaceBookOrganization(
        [...data.bookLists.filter(list => !existingListIds.has(list.id)), ...existingLists],
        [...data.bookRelations.filter(relation => !existingRelationIds.has(relation.id)), ...existingRelations]
      )
    } else {
      // 覆盖模式：完全替换
      saveBooks(data.books)
      replaceAIUsageRecords(data.aiUsageRecords)
      replaceBookOrganization(data.bookLists, data.bookRelations)
    }
  }
}

// 获取数据统计信息
export function getDataStats(): {
  totalBooks: number
  totalNotes: number
  totalPractices: number
  totalQARecords: number
  dataSize: string
} {
  const books = getBooks()
  const settings = getSettings()
  const aiUsageRecords = getAIUsageRecords()
  const bookLists = getBookLists()
  const bookRelations = getBookRelations()

  const totalNotes = books.reduce((sum, b) => sum + (b.noteRecords?.length || 0), 0)
  const totalPractices = books.reduce((sum, b) => sum + (b.practiceRecords?.length || 0), 0)
  const totalQARecords = books.reduce((sum, b) => sum + (b.qaPracticeRecords?.length || 0), 0)

  // 分段统计，避免大书库为显示大小额外构造一份完整 JSON 副本。
  const encoder = new TextEncoder()
  let dataSizeInBytes = encoder.encode(`{"settings":${JSON.stringify(settings)},"books":[`).byteLength
  books.forEach((book, index) => {
    if (index > 0) dataSizeInBytes += 1
    dataSizeInBytes += encoder.encode(JSON.stringify(book)).byteLength
  })
  dataSizeInBytes += encoder.encode(
    `],"aiUsageRecords":${JSON.stringify(aiUsageRecords)},"bookLists":${JSON.stringify(bookLists)},"bookRelations":${JSON.stringify(bookRelations)}}`
  ).byteLength
  const dataSize = formatBytes(dataSizeInBytes)

  return {
    totalBooks: books.length,
    totalNotes,
    totalPractices,
    totalQARecords,
    dataSize
  }
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}
