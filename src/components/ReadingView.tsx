'use client'

import { useState, useEffect, useRef, type CSSProperties } from 'react'
import type OpenAI from 'openai'
import { logger } from '@/lib/logger'
import { Book, BookAnalysisTask, BookBookmark, BookChapter, HighlightColor, NoteRecord, AppSettings, addQuoteFromSelection, updateBook, addPracticeRecord, deletePracticeRecord, flushPendingStoreWrites, getBook, isQAPracticeRecordComplete, reloadBookFromPersistence } from '@/lib/store'
import { createLocalId } from '@/lib/localId'
import { showAppConfirm } from '@/lib/appDialog'
import { parseDocument } from '@/lib/document-parser'
import { Language, t } from '@/lib/i18n'
import { LEARNING_PHASES, generateSystemPrompt, generatePhasePrompt, generateReviewPrompt, normalizeReadingEvidence } from '@/lib/feynman-prompts'
import { AI_CONTEXT_LIMIT_EXCEEDED, AI_DATA_CONSENT_REQUIRED, AI_OUTPUT_INCOMPLETE, chat, chatJson, createDeepSeekClient, generateBookMetadata, isDeepSeekAuthenticationError, parsePracticeEvaluation } from '@/lib/deepseek'
import { AI_REQUEST_CANCELLED, AI_TASK_BUSY } from '@/lib/aiRequestManager'
import { tokendanceRecoveryMessage } from '@/lib/tokendance'
import { deepSeekSunsetMessage } from '@/lib/aiProviderPolicy'
import LoadingQuotes from './LoadingQuotes'
import PhaseResult from './PhaseResult'
import QAPractice from './QAPractice'
import MarkdownRenderer from './MarkdownRenderer'
import SourceEvidence from './SourceEvidence'
import CopyContentButton from './CopyContentButton'
import BookRecommendations from './BookRecommendations'
import BookReader, {
  ReaderBookmarkDraft,
  ReaderBookmarkPatch,
  ReaderHighlightDraft,
  ReaderHighlightPatch
} from './BookReader'
import HighlightImportDialog from './HighlightImportDialog'
import QuickPractice, { type QuickPracticeSelection } from './QuickPractice'
import {
  clampCompletedPhaseCount,
  completePhase,
  getInitialPhaseIndex,
  isPhaseCompleted,
  isPhaseUnlocked
} from '@/lib/learningProgress'
import { MAX_AI_ANSWER_LENGTH, MAX_BOOKMARKS_PER_BOOK, MAX_NOTE_LENGTH } from '@/lib/dataLimits'
import { DEFAULT_HIGHLIGHT_COLOR, normalizeNoteTags } from '@/lib/readerAnnotations'
import HighlightColorPicker, { colorLabel, HIGHLIGHT_DOT_CLASSES } from './HighlightColorPicker'
import ScoringCriteriaDisplay from './ScoringCriteriaDisplay'
import AppIcon, { AppIconName, AppIconTone } from './AppIcon'
import { buildMissingBookMetadataUpdates, needsBookMetadataEnrichment } from '@/lib/bookMetadata'
import BookListManager from './BookListManager'
import { BookLearningAnalytics } from './Charts'
import { useAccountAccess } from './AuthGuard'
import { READING_STEP_HISTORY_KEY } from '@/lib/appRoutes'
import type { AssistantSourceTarget } from '@/lib/assistantSources'
import { createSelectionSource } from '@/lib/selectionSources'
import SelectableContent from './SelectableContent'
import styles from './ReadingWorkspace.module.css'

interface Props {
  book: Book
  apiKey: string
  lang: Language
  quotes?: { text: string; author: string }[]
  sourceTarget?: AssistantSourceTarget | null
  onBack: () => void
  onOpenSettings: () => void
  onQuoteAdded?: (settings: AppSettings) => void
}

type TabType = 'reader' | 'phase' | 'practice' | 'notes' | 'recommendations'

const readingModes: Array<{
  key: TabType
  icon: AppIconName
  zh: [full: string, compact: string]
  en: [full: string, compact: string]
}> = [
  { key: 'reader', icon: 'bookOpen', zh: ['阅读原文', '原文'], en: ['Read', 'Read'] },
  { key: 'phase', icon: 'library', zh: ['阶段学习', '学习'], en: ['Learning', 'Learn'] },
  { key: 'notes', icon: 'note', zh: ['我的笔记', '笔记'], en: ['Notes', 'Notes'] },
  { key: 'practice', icon: 'graduation', zh: ['费曼实践', '练习'], en: ['Practice', 'Practice'] },
  { key: 'recommendations', icon: 'bookOpen', zh: ['相关推荐', '推荐'], en: ['Recommendations', 'Related'] }
]

type ReadingStepHistoryState = {
  [READING_STEP_HISTORY_KEY]?: true
  view?: string
  bookId?: string
  readingBookId?: string
  readingTab?: TabType
  readingPhase?: number
}

type AnalysisTaskEvent = {
  task: BookAnalysisTask
  responses: Record<string, string>
}

const activeAnalysisTasks = new Map<string, AnalysisTaskEvent>()
const analysisTaskListeners = new Map<string, Set<(event: AnalysisTaskEvent) => void>>()

function publishAnalysisTask(bookId: string, event: AnalysisTaskEvent): void {
  activeAnalysisTasks.set(bookId, event)
  analysisTaskListeners.get(bookId)?.forEach(listener => listener(event))
}

function subscribeToAnalysisTask(bookId: string, listener: (event: AnalysisTaskEvent) => void): () => void {
  const listeners = analysisTaskListeners.get(bookId) || new Set<(event: AnalysisTaskEvent) => void>()
  listeners.add(listener)
  analysisTaskListeners.set(bookId, listeners)
  const current = activeAnalysisTasks.get(bookId)
  if (current) listener(current)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) analysisTaskListeners.delete(bookId)
  }
}

const phaseIconNames: Record<string, AppIconName> = {
  background: 'scan',
  overview: 'library',
  deepDive: 'target',
  critical: 'scale',
  reception: 'users',
  synthesis: 'route'
}

const phaseIconTones: Record<string, AppIconTone> = {
  background: 'cyan',
  overview: 'blue',
  deepDive: 'green',
  critical: 'amber',
  reception: 'violet',
  synthesis: 'blue'
}

function aiTaskErrorMessage(error: unknown, lang: Language): string | null {
  if (!(error instanceof Error)) return null
  const status = typeof error === 'object' && error && 'status' in error
    ? Number((error as { status?: unknown }).status)
    : 0
  if (status === 401 || status === 403) {
    return lang === 'zh'
      ? 'TokenDance API Key 未授权或已失效，请前往设置重新授权后重试。'
      : 'The TokenDance API key is not authorized or has expired. Reauthorize it in Settings and retry.'
  }
  if (status === 429) {
    return lang === 'zh'
      ? 'TokenDance 当前请求较多，请稍后重试。'
      : 'TokenDance is handling many requests right now. Please retry shortly.'
  }
  if (error.message === 'Failed to fetch' || error.message.toLowerCase().includes('networkerror')) {
    return lang === 'zh'
      ? '无法连接 AI 服务。请检查网络、浏览器扩展拦截和 TokenDance API Key，然后重试。'
      : 'Unable to reach the AI service. Check your network, browser extensions, and TokenDance API key, then retry.'
  }
  if (error.message === 'DEEPSEEK_OFFICIAL_CHANNEL_SUNSET') return deepSeekSunsetMessage(lang)
  if (error.message === AI_REQUEST_CANCELLED) {
    return lang === 'zh' ? '本次 AI 请求已停止，已完成的阶段均已保存，可继续分析剩余阶段。' : 'The AI request stopped. Completed phases were saved; you can continue the remaining phases.'
  }
  if (error.message === AI_TASK_BUSY) {
    return lang === 'zh' ? '已有 AI 任务正在运行，请等待完成或先取消当前任务。' : 'Another AI task is running. Wait for it to finish or cancel it first.'
  }
  if (error.message === AI_OUTPUT_INCOMPLETE) {
    return lang === 'zh' ? 'AI 输出未通过完整性或原文引用校验，请重试。' : 'The AI output failed completeness or source-citation validation. Try again.'
  }
  const recovery = tokendanceRecoveryMessage(error, lang)
  if (recovery) return recovery
  return null
}

export default function ReadingView({ book: initialBook, apiKey, lang, quotes = [], sourceTarget, onBack, onOpenSettings, onQuoteAdded }: Props) {
  const { isAuthenticated, requestLogin } = useAccountAccess()
  const [book, setBook] = useState(initialBook)
  const defaultTab: TabType = Boolean(initialBook.documentContent?.trim()) && Object.keys(initialBook.responses || {}).length === 0
    ? 'reader'
    : 'phase'
  const [activeTab, setActiveTab] = useState<TabType>(defaultTab)
  const [currentPhase, setCurrentPhase] = useState(
    getInitialPhaseIndex(
      initialBook.currentPhase,
      LEARNING_PHASES.length,
      Object.keys(initialBook.responses || {}).length > 0
    )
  )
  const [responses, setResponses] = useState<Record<string, string>>(initialBook.responses || {})
  const [analysisTask, setAnalysisTask] = useState<BookAnalysisTask | undefined>(initialBook.analysisTask)
  const [loading, setLoading] = useState(false)
  const [analyzingInBackground, setAnalyzingInBackground] = useState(false)
  const [client, setClient] = useState<OpenAI | null>(null)
  const [aiConsentRequired, setAiConsentRequired] = useState(false)
  const [apiKeyInvalid, setApiKeyInvalid] = useState(false)
  const [teachingNote, setTeachingNote] = useState('')
  const [practiceError, setPracticeError] = useState<string | null>(null)
  const [practiceStatus, setPracticeStatus] = useState<'idle' | 'evaluating' | 'saving' | 'saved'>('idle')
  const [pendingPracticeEvaluation, setPendingPracticeEvaluation] = useState<ReturnType<typeof parsePracticeEvaluation> | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [savingProgress, setSavingProgress] = useState(false)
  const [noteRecords, setNoteRecords] = useState<NoteRecord[]>(initialBook.noteRecords || [])
  const [newNote, setNewNote] = useState('')
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editingNoteContent, setEditingNoteContent] = useState('')
  const [editingNoteColor, setEditingNoteColor] = useState<HighlightColor>(DEFAULT_HIGHLIGHT_COLOR)
  const [noteSaving, setNoteSaving] = useState(false)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [bookmarkSaving, setBookmarkSaving] = useState(false)
  const [showHighlightImport, setShowHighlightImport] = useState(false)
  const [quickPractice, setQuickPractice] = useState<{ noteId?: string; selection?: QuickPracticeSelection } | null>(null)
  const [readerFocusChapter, setReaderFocusChapter] = useState<number | null>(null)
  const [readerFocusOffset, setReaderFocusOffset] = useState<number | null>(null)
  const [noteSourceFilter, setNoteSourceFilter] = useState<'all' | 'reading' | 'import' | 'manual'>('all')
  const [noteTagFilter, setNoteTagFilter] = useState<string | null>(null)
  const [recommendations, setRecommendations] = useState<string>(initialBook.recommendations || '')
  const [loadingRecommendations, setLoadingRecommendations] = useState(false)
  const [showPracticeHistory, setShowPracticeHistory] = useState(false)
  const [qaShowHistory, setQaShowHistory] = useState(false)
  const [metadataEnrichmentStatus, setMetadataEnrichmentStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [showBookOrganizer, setShowBookOrganizer] = useState(false)
  const [showLearningCharts, setShowLearningCharts] = useState(false)
  const analysisInFlightRef = useRef(false)
  const progressSaveInFlightRef = useRef(false)
  const practiceSubmissionRef = useRef(false)
  const practiceDeletionIdsRef = useRef(new Set<string>())
  const noteMutationInFlightRef = useRef(false)
  const bookmarkMutationInFlightRef = useRef(false)
  const metadataEnrichmentAttemptsRef = useRef(new Set<string>())
  const currentBookIdRef = useRef(book.id)
  const missingApiKey = apiKey.trim().length === 0
  const needsAiConfiguration = missingApiKey || aiConsentRequired || apiKeyInvalid
  const practiceBusy = practiceStatus === 'evaluating' || practiceStatus === 'saving'
  const analysisRunning = loading || analyzingInBackground || analysisTask?.status === 'running'
  /** 用户的划线 / 笔记，作为费曼复述的核对依据，[H#] 编号与来源核对面板一致。 */
  const readingEvidence = normalizeReadingEvidence(
    noteRecords.map(record => ({
      quote: record.quote,
      note: record.quote ? (record.content === record.quote ? undefined : record.content) : record.content,
      chapterTitle: record.chapterTitle,
      source: record.source
    }))
  )
  const readingPercentage = Number.isFinite(book.readingProgress?.percentage)
    ? Math.max(0, Math.min(100, Math.round(book.readingProgress!.percentage)))
    : null

  const pushReadingStep = (nextTab: TabType, nextPhase: number) => {
    window.history.pushState(
      {
        ...window.history.state,
        [READING_STEP_HISTORY_KEY]: true,
        readingBookId: book.id,
        readingTab: nextTab,
        readingPhase: nextPhase
      } satisfies ReadingStepHistoryState,
      '',
      window.location.href
    )
  }

  useEffect(() => {
    const currentState = window.history.state as ReadingStepHistoryState | null
    const validTabs: TabType[] = ['reader', 'phase', 'practice', 'notes', 'recommendations']
    const hasCurrentReadingState = currentState?.[READING_STEP_HISTORY_KEY] &&
      currentState.view === 'reading' &&
      currentState.bookId === book.id &&
      currentState.readingBookId === book.id &&
      new URLSearchParams(window.location.search).get('view') === 'reading' &&
      new URLSearchParams(window.location.search).get('bookId') === book.id
    const initialTab = hasCurrentReadingState && currentState?.readingTab && validTabs.includes(currentState.readingTab)
      ? currentState.readingTab
      : defaultTab
    const initialPhase = hasCurrentReadingState && typeof currentState?.readingPhase === 'number'
      ? Math.max(0, Math.min(LEARNING_PHASES.length - 1, currentState.readingPhase))
      : currentPhase

    if (!currentState?.[READING_STEP_HISTORY_KEY] || currentState.readingBookId !== book.id) {
      window.history.replaceState(
        {
          ...window.history.state,
          [READING_STEP_HISTORY_KEY]: true,
          readingBookId: book.id,
          readingTab: initialTab,
          readingPhase: initialPhase
        } satisfies ReadingStepHistoryState,
        '',
        window.location.href
      )
    } else {
      setActiveTab(initialTab)
      setCurrentPhase(initialPhase)
    }

    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as ReadingStepHistoryState | null
      if (!state?.[READING_STEP_HISTORY_KEY]) return
      if (state.readingTab && validTabs.includes(state.readingTab)) setActiveTab(state.readingTab)
      if (typeof state.readingPhase === 'number') {
        setCurrentPhase(Math.max(0, Math.min(LEARNING_PHASES.length - 1, state.readingPhase)))
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
    // The history entry is initialized once for this reading session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleQuoteSelected = async (text: string) => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能保存金句，并在其他设备查看。' : 'Sign in to save quotes and view them on other devices.')
      return
    }
    const nextSettings = addQuoteFromSelection(text)
    onQuoteAdded?.(nextSettings)
    await flushPendingStoreWrites()
  }
  
  // 用于滚动定位的ref
  const readingTabsRef = useRef<HTMLDivElement>(null)
  const phaseProgressRef = useRef<HTMLDivElement>(null)
  const phaseContentRef = useRef<HTMLDivElement>(null)
  const practiceHistoryRef = useRef<HTMLDivElement>(null)
  const qaHistoryRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!sourceTarget || sourceTarget.bookId !== book.id) return

    if (sourceTarget.kind === 'book' || sourceTarget.kind === 'phase') setActiveTab('phase')
    if (sourceTarget.kind === 'original') {
      setActiveTab('reader')
      if (typeof sourceTarget.offset === 'number') setReaderFocusOffset(sourceTarget.offset)
    }
    if (sourceTarget.kind === 'note' || sourceTarget.kind === 'bookmark') setActiveTab('notes')
    if (sourceTarget.kind === 'practice' || sourceTarget.kind === 'question') setActiveTab('practice')
    if (sourceTarget.kind === 'recommendation') setActiveTab('recommendations')

    if (sourceTarget.kind === 'phase' && sourceTarget.phaseId) {
      const phaseIndex = LEARNING_PHASES.findIndex(phase => phase.id === sourceTarget.phaseId)
      if (phaseIndex >= 0 && responses[sourceTarget.phaseId]) setCurrentPhase(phaseIndex)
    }
    if (sourceTarget.kind === 'practice') setShowPracticeHistory(true)
    if (sourceTarget.kind === 'question') setQaShowHistory(true)

    let cancelled = false
    let retryTimer: number | null = null
    let highlightTimer: number | null = null
    let attempts = 0

    const findTarget = (): HTMLElement | null => {
      const elements = Array.from(document.querySelectorAll<HTMLElement>('[data-reading-source-kind]'))
      return elements.find(element => {
        if (element.dataset.readingSourceKind !== sourceTarget.kind) return false
        const sourceId = element.dataset.readingSourceId
        if (sourceTarget.kind === 'book' || sourceTarget.kind === 'original' || sourceTarget.kind === 'recommendation') return sourceId === sourceTarget.bookId
        if (sourceTarget.kind === 'phase') return sourceId === sourceTarget.phaseId
        return sourceId === sourceTarget.recordId
      }) || null
    }

    const findQuestionTarget = (recordTarget: HTMLElement): HTMLElement => {
      if (sourceTarget.kind !== 'question' || sourceTarget.questionIndex === undefined) return recordTarget
      const questions = Array.from(recordTarget.querySelectorAll<HTMLElement>('[data-reading-source-question-index]'))
      return questions.find(element => Number(element.dataset.readingSourceQuestionIndex) === sourceTarget.questionIndex) || recordTarget
    }

    const fallbackTarget = (): HTMLElement | null => {
      if (sourceTarget.kind === 'question') return qaHistoryRef.current
      if (sourceTarget.kind === 'practice') return practiceHistoryRef.current
      if (sourceTarget.kind === 'phase') return phaseProgressRef.current
      if (sourceTarget.kind === 'original') return document.querySelector<HTMLElement>('[data-reading-source-kind="original"]')
      return document.querySelector<HTMLElement>('[data-reading-source-kind="book"]')
    }

    const locate = () => {
      if (cancelled) return
      const exactTarget = findTarget()
      const target = exactTarget ? findQuestionTarget(exactTarget) : null
      if (!target && !exactTarget && attempts < 10) {
        attempts += 1
        retryTimer = window.setTimeout(locate, 50)
        return
      }

      const resolvedTarget = target || fallbackTarget()
      if (!resolvedTarget) return
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      resolvedTarget.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center'
      })
      resolvedTarget.classList.remove('reading-source-highlight')
      void resolvedTarget.offsetWidth
      resolvedTarget.classList.add('reading-source-highlight')
      highlightTimer = window.setTimeout(() => {
        resolvedTarget.classList.remove('reading-source-highlight')
      }, reducedMotion ? 1200 : 2200)
    }

    const animationFrame = window.requestAnimationFrame(locate)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(animationFrame)
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      if (highlightTimer !== null) window.clearTimeout(highlightTimer)
    }
  }, [book.id, responses, sourceTarget])

  useEffect(() => {
    let cancelled = false
    setClient(null)
    setAiConsentRequired(false)
    setApiKeyInvalid(false)

    if (apiKey && isAuthenticated) {
      void createDeepSeekClient(apiKey)
        .then(client => {
          if (!cancelled) setClient(client)
        })
        .catch(error => {
          if (cancelled) return
          if (error instanceof Error && error.message === AI_DATA_CONSENT_REQUIRED) {
            setAiConsentRequired(true)
            return
          }
          logger.error('Failed to initialize AI client:', error)
        })
    }

    return () => {
      cancelled = true
    }
  }, [apiKey, isAuthenticated])

  useEffect(() => {
    currentBookIdRef.current = book.id
  }, [book.id])

  useEffect(() => {
    setAnalysisTask(book.analysisTask)
    return subscribeToAnalysisTask(book.id, event => {
      setAnalysisTask(event.task)
      setResponses(event.responses)
      setBook(current => current.id === book.id ? { ...current, responses: event.responses, analysisTask: event.task } : current)
      setAnalyzingInBackground(event.task.status === 'running')
    })
  }, [book.id, book.analysisTask])

  useEffect(() => {
    if (!isAuthenticated || !client || analyzingInBackground || analysisTask?.status === 'running' || !needsBookMetadataEnrichment(book) || metadataEnrichmentAttemptsRef.current.has(book.id)) return

    const targetBookId = book.id
    metadataEnrichmentAttemptsRef.current.add(targetBookId)
    setMetadataEnrichmentStatus('loading')

    void (async () => {
      try {
        const candidate = await generateBookMetadata(
          client,
          book.name,
          book.author,
          book.description,
          book.documentContent,
          { task: 'book-metadata', bookId: targetBookId }
        )
        const latestBook = getBook(targetBookId) || book
        const updates = buildMissingBookMetadataUpdates(latestBook, candidate)

        if (Object.keys(updates).length > 0) {
          updateBook(targetBookId, updates)
          await flushPendingStoreWrites()
          const persistedBook = getBook(targetBookId)
          if (currentBookIdRef.current === targetBookId && persistedBook) setBook(persistedBook)
        }

        if (currentBookIdRef.current === targetBookId) setMetadataEnrichmentStatus('idle')
      } catch (error) {
        if (isDeepSeekAuthenticationError(error)) setApiKeyInvalid(true)
        logger.warn('Automatic book metadata enrichment was not completed.')
        if (currentBookIdRef.current === targetBookId) setMetadataEnrichmentStatus('error')
      }
    })()
  }, [client, analyzingInBackground, analysisTask?.status, book, isAuthenticated])

  // 确保打开书籍时页面滚动到顶部
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [book.id])

  const handleAnalyzeAll = async () => {
    if (analysisInFlightRef.current) return
    const activeTask = activeAnalysisTasks.get(book.id)
    if (activeTask?.task.status === 'running') {
      setAnalysisTask(activeTask.task)
      setResponses(activeTask.responses)
      setAnalyzingInBackground(true)
      return
    }
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能使用 AI 分析，并保存你的学习记录。' : 'Sign in to use AI analysis and save your learning history.')
      return
    }
    if (missingApiKey) {
      setAnalysisError(lang === 'zh'
        ? '使用 AI 深度分析前，请先前往设置连接并保存 TokenDance API Key。'
        : 'Connect and save your TokenDance API key in Settings before using AI analysis.')
      return
    }
    if (!client) {
      setAnalysisError(aiConsentRequired
        ? (lang === 'zh' ? '请先在设置中同意 AI 数据传输。' : 'Please consent to AI data transfer in Settings.')
        : (lang === 'zh' ? 'TokenDance AI 尚未就绪，请前往设置检查授权后重试。' : 'TokenDance AI is not ready. Check the authorization in Settings and try again.'))
      return
    }
    analysisInFlightRef.current = true
    setLoading(true)
    setAnalyzingInBackground(true)
    setAnalysisError(null)
    
    const systemPrompt = generateSystemPrompt(book.name, lang)
    const newResponses: Record<string, string> = { ...responses }
    const now = Date.now()
    const runningTask: BookAnalysisTask = {
      status: 'running',
      completedPhaseIds: LEARNING_PHASES.filter(phase => newResponses[phase.id]).map(phase => phase.id),
      startedAt: analysisTask?.startedAt || now,
      updatedAt: now,
    }
    publishAnalysisTask(book.id, { task: runningTask, responses: newResponses })
    setAnalysisTask(runningTask)
    updateBook(book.id, { analysisTask: runningTask })
    let hasMarkedAsReading = book.status !== 'unread'

    const failedPhases: string[] = []
    let authenticationFailed = false
    let contextLimitExceeded = false
    let interruptedMessage: string | null = null

    try {
      await flushPendingStoreWrites()
      for (let i = 0; i < LEARNING_PHASES.length; i++) {
        const phase = LEARNING_PHASES[i]
        
        // 如果已经有结果了，跳过
        if (newResponses[phase.id]) continue

        const phaseTask: BookAnalysisTask = {
          ...runningTask,
          currentPhaseId: phase.id,
          updatedAt: Date.now(),
        }
        publishAnalysisTask(book.id, { task: phaseTask, responses: newResponses })
        setAnalysisTask(phaseTask)
        
        try {
          const prompt = generatePhasePrompt(book.name, phase.id, lang, Boolean(book.documentContent))
          const requiredHeadings = [...prompt.matchAll(/^##\s+(.+)$/gm)].map(match => match[1].trim())
          const response = await chat(client, systemPrompt, prompt, book.documentContent, {
            requiredHeadings,
            requireSourceCitations: Boolean(book.documentContent),
            requestContext: { task: `phase-${phase.id}`, bookId: book.id }
          })
          newResponses[phase.id] = response

          const completedTask: BookAnalysisTask = {
            status: 'running',
            completedPhaseIds: LEARNING_PHASES.filter(item => newResponses[item.id]).map(item => item.id),
            startedAt: runningTask.startedAt,
            updatedAt: Date.now(),
            ...(i + 1 < LEARNING_PHASES.length ? { currentPhaseId: LEARNING_PHASES[i + 1].id } : {}),
          }

          updateBook(book.id, {
            responses: { ...newResponses },
            analysisTask: completedTask,
            ...(!hasMarkedAsReading ? { status: 'reading' as const } : {})
          })
          await flushPendingStoreWrites()
          const persistedBook = getBook(book.id)
          if (persistedBook) setBook(persistedBook)
          setResponses({ ...newResponses })
          setAnalysisTask(completedTask)
          publishAnalysisTask(book.id, { task: completedTask, responses: { ...newResponses } })
          hasMarkedAsReading = true
        } catch (error) {
          const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
          if (persistedBook) {
            setBook(persistedBook)
            setResponses(persistedBook.responses || {})
            Object.keys(newResponses).forEach(key => delete newResponses[key])
            Object.assign(newResponses, persistedBook.responses || {})
          }
          if (isDeepSeekAuthenticationError(error)) {
            authenticationFailed = true
            setApiKeyInvalid(true)
            logger.warn('DeepSeek rejected the configured API key.')
            break
          }
          if (error instanceof Error && error.message === AI_CONTEXT_LIMIT_EXCEEDED) {
            contextLimitExceeded = true
            logger.warn('Phase analysis stopped because the reduced document context was still too long.')
            break
          }
          const taskError = aiTaskErrorMessage(error, lang)
          if (taskError) {
            interruptedMessage = taskError
            break
          }
          logger.error(`Phase analysis failed: ${phase.id}`, error)
          failedPhases.push(t(lang, `phases.${phase.id}.subtitle`))
        }
      }

      if (Object.keys(newResponses).length > 0) {
        setCurrentPhase(0)
      }
      if (interruptedMessage) {
        setAnalysisError(interruptedMessage)
      } else if (authenticationFailed) {
        setAnalysisError(lang === 'zh'
          ? '当前 TokenDance API Key 无效或已失效，请前往设置重新授权。'
          : 'The current TokenDance API key is invalid or expired. Reauthorize it in Settings.')
      } else if (contextLimitExceeded) {
        setAnalysisError(lang === 'zh'
          ? '文档上下文仍然过长，系统已自动缩减后重试但未成功。请拆分文档后重新上传，已完成的阶段不会丢失。'
          : 'The document context is still too long after automatic reduction. Split and upload the document again; completed phases were kept.')
      } else if (failedPhases.length > 0) {
        setAnalysisError(lang === 'zh'
          ? `${failedPhases.join('、')}分析失败，已成功的阶段已保存，可点击重试继续补齐。`
          : `${failedPhases.join(', ')} failed. Successful phases were saved; retry to complete the missing phases.`)
      }
      const finalError = interruptedMessage || (authenticationFailed
        ? (lang === 'zh' ? '当前 TokenDance API Key 无效或已失效，请前往设置重新授权。' : 'The current TokenDance API key is invalid or expired. Reauthorize it in Settings.')
        : contextLimitExceeded
          ? (lang === 'zh' ? '文档上下文仍然过长，系统已自动缩减后重试但未成功。' : 'The document context is still too long after automatic reduction.')
          : failedPhases.length > 0
            ? (lang === 'zh' ? `${failedPhases.join('、')}分析失败，请点击继续分析。` : `${failedPhases.join(', ')} failed. Click continue to retry.`)
            : null)
      const finalTask: BookAnalysisTask = {
        status: finalError ? 'failed' : 'completed',
        completedPhaseIds: LEARNING_PHASES.filter(item => newResponses[item.id]).map(item => item.id),
        startedAt: runningTask.startedAt,
        updatedAt: Date.now(),
        ...(finalError ? { error: finalError } : {}),
      }
      updateBook(book.id, { responses: { ...newResponses }, analysisTask: finalTask })
      await flushPendingStoreWrites()
      setAnalysisTask(finalTask)
      publishAnalysisTask(book.id, { task: finalTask, responses: { ...newResponses } })
    } finally {
      analysisInFlightRef.current = false
      setLoading(false)
      setAnalyzingInBackground(false)
      if (activeAnalysisTasks.get(book.id)?.task.status !== 'running') activeAnalysisTasks.delete(book.id)
    }
  }

  useEffect(() => {
    if (!client || !isAuthenticated || analysisTask?.status !== 'running' || analysisInFlightRef.current) return
    if (activeAnalysisTasks.get(book.id)?.task.status === 'running') {
      setAnalyzingInBackground(true)
      return
    }
    void handleAnalyzeAll()
    // The callback intentionally uses the latest client, book, and settings;
    // the persisted task status is the only resume trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, isAuthenticated, analysisTask?.status, book.id])

  const scrollToReadingAnchor = (target: React.RefObject<HTMLDivElement | null>) => {
    const scroll = () => target.current?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start'
    })

    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(scroll)
    else window.setTimeout(scroll, 0)
  }

  const handleTabChange = (tab: TabType) => {
    if (tab !== activeTab) pushReadingStep(tab, currentPhase)
    setActiveTab(tab)
    scrollToReadingAnchor(readingTabsRef)
  }

  const handlePhaseChange = (idx: number) => {
    if (idx !== currentPhase) pushReadingStep(activeTab, idx)
    setCurrentPhase(idx)
    scrollToReadingAnchor(phaseContentRef)
  }

  /** 从笔记、划线或书签跳回原文：切到阅读 tab，并按字符偏移或章节定位。 */
  const handleOpenReaderAtChapter = (chapterIndex?: number, offset?: number) => {
    setReaderFocusChapter(typeof chapterIndex === 'number' && chapterIndex >= 0 ? chapterIndex : null)
    setReaderFocusOffset(typeof offset === 'number' && Number.isFinite(offset) && offset >= 0 ? offset : null)
    handleTabChange('reader')
  }

  // 离开阅读 tab 时清空定位请求，保证下次点击同一处仍能跳转。
  useEffect(() => {
    if (activeTab === 'reader') return
    if (readerFocusChapter !== null) setReaderFocusChapter(null)
    if (readerFocusOffset !== null) setReaderFocusOffset(null)
  }, [activeTab, readerFocusChapter, readerFocusOffset])

  const visibleAnalysisError = analysisError || analysisTask?.error || null

  const handleNextPhase = () => {
    if (currentPhase < LEARNING_PHASES.length - 1) {
      handlePhaseChange(currentPhase + 1)
      return
    }

    handleTabChange('practice')
  }

  const handleCompletePhase = async () => {
    if (progressSaveInFlightRef.current) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能保存阅读进度。' : 'Sign in to save reading progress.')
      return
    }
    const completedCount = clampCompletedPhaseCount(book.currentPhase, LEARNING_PHASES.length)
    const newProgress = completePhase(currentPhase, completedCount, LEARNING_PHASES.length)

    progressSaveInFlightRef.current = true
    setSavingProgress(true)
    setAnalysisError(null)
    try {
      if (newProgress !== completedCount) updateBook(book.id, { currentPhase: newProgress })
      await flushPendingStoreWrites()
      const persistedBook = getBook(book.id)
      if (persistedBook) setBook(persistedBook)

      if (currentPhase === LEARNING_PHASES.length - 1) {
        handleTabChange('practice')
      } else {
        handlePhaseChange(currentPhase + 1)
      }
    } catch (error) {
      const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
      if (persistedBook) setBook(persistedBook)
      logger.error('Learning progress save failed:', error)
      setAnalysisError(lang === 'zh'
        ? '阶段进度未能保存，页面未继续跳转。请检查登录和网络后重试。'
        : 'Phase progress could not be saved. The page did not advance; check sign-in and network, then try again.')
    } finally {
      progressSaveInFlightRef.current = false
      setSavingProgress(false)
    }
  }

  const handleSubmitPractice = async () => {
    if (practiceSubmissionRef.current) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能使用 AI 点评并保存费曼实践记录。' : 'Sign in to use AI review and save Feynman practice records.')
      return
    }
    if (teachingNote.length > MAX_AI_ANSWER_LENGTH) {
      setPracticeError(lang === 'zh'
        ? `教学内容不能超过 ${MAX_AI_ANSWER_LENGTH.toLocaleString()} 个字符。`
        : `Teaching content cannot exceed ${MAX_AI_ANSWER_LENGTH.toLocaleString()} characters.`)
      return
    }
    if (teachingNote.length < 200) {
      setPracticeError(lang === 'zh' ? '教学内容至少需要 200 字。' : 'Teaching content must be at least 200 characters.')
      return
    }
    if (!client) {
      setPracticeError(missingApiKey
        ? (lang === 'zh' ? '提交 AI 评估前，请先在设置中连接并保存 TokenDance API Key。' : 'Connect and save your TokenDance API key in Settings before AI review.')
        : aiConsentRequired
          ? (lang === 'zh' ? '请先在设置中同意 AI 数据传输后再提交。' : 'Please consent to AI data transfer in Settings before submitting.')
          : (lang === 'zh' ? 'TokenDance AI 尚未就绪，请前往设置检查授权后重试。' : 'TokenDance AI is not ready. Check the authorization in Settings and try again.'))
      return
    }
    practiceSubmissionRef.current = true
    setPracticeError(null)
    setPendingPracticeEvaluation(null)
    setPracticeStatus('evaluating')
    
    try {
      const prompt = generateReviewPrompt(book.name, teachingNote, lang, readingEvidence, {
        readingProgress: book.readingProgress
      })
      const systemPrompt = generateSystemPrompt(book.name, lang)
      const sessionId = createLocalId()
      let response: string

      try {
        response = await chatJson(client, systemPrompt, prompt, book.documentContent, {
          requireSourceCitations: Boolean(book.documentContent),
          requestContext: { task: 'teaching-evaluation', bookId: book.id, sessionId }
        })
      } catch (error) {
        logger.error('Practice evaluation request failed:', error)
        const contextLimitExceeded = error instanceof Error && error.message === AI_CONTEXT_LIMIT_EXCEEDED
        const taskError = aiTaskErrorMessage(error, lang)
        setPracticeError(taskError || (contextLimitExceeded
          ? (lang === 'zh'
              ? '文档上下文过长，系统自动缩减后仍未完成评分。你填写的教学内容已保留，请拆分文档后重试。'
              : 'The document context is too long even after automatic reduction. Your teaching content was kept; split the document and try again.')
          : (lang === 'zh'
              ? '评分请求失败，请检查 TokenDance 授权和网络后重试。'
              : 'The evaluation request failed. Check your TokenDance authorization and network, then try again.')))
        return
      }

      let result: ReturnType<typeof parsePracticeEvaluation>
      try {
        result = parsePracticeEvaluation(response)
      } catch (error) {
        logger.error('Practice evaluation response was invalid:', error)
        setPracticeError(lang === 'zh'
          ? 'AI 未返回有效评分，本次内容已保留，请重新提交。'
          : 'AI did not return a valid evaluation. Your content was kept; please submit again.')
        return
      }

      setPendingPracticeEvaluation(result)
      setPracticeStatus('saving')
      try {
        // addPracticeRecord 会自动检查并更新状态
        const savedRecord = addPracticeRecord(book.id, {
          sessionId,
          content: teachingNote,
          aiReview: result.review,
          scores: result.scores,
          passed: result.passed
        })
        await flushPendingStoreWrites()

        // 重新获取更新后的 book 数据
        const updatedBook = getBook(book.id)
        if (!updatedBook?.practiceRecords?.some(record => record.id === savedRecord.id)) {
          throw new Error('Saved practice record is missing')
        }
        setBook(updatedBook)
        setPendingPracticeEvaluation(null)
        setPracticeStatus('saved')

        setShowPracticeHistory(true)
        setTimeout(() => {
          practiceHistoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }, 100)

        setTeachingNote('')
      } catch (error) {
        const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
        if (persistedBook) setBook(persistedBook)
        logger.error('Practice record save failed:', error)
        setPracticeError(lang === 'zh'
          ? '评分已完成，但保存记录失败。请稍后重试。'
          : 'The evaluation completed, but the record could not be saved. Please try again later.')
      }
    } catch (error) {
      logger.error('Practice submission failed:', error)
      setPracticeError(lang === 'zh'
        ? '评估未能完成，教学内容已保留，请重试。'
        : 'Evaluation could not be completed. Your teaching content was kept; please retry.')
    } finally {
      practiceSubmissionRef.current = false
      setPracticeStatus(current => current === 'saved' ? current : 'idle')
    }
  }

  const handleDeleteRecord = async (recordId: string) => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能管理实践记录。' : 'Sign in to manage practice records.')
      return
    }
    if (practiceDeletionIdsRef.current.has(recordId)) return
    const confirmed = await showAppConfirm({
      title: lang === 'zh' ? '删除实践记录' : 'Delete practice record',
      message: lang === 'zh' ? '确定删除这条费曼实践记录吗？删除后无法撤销。' : 'Delete this Feynman practice record? This cannot be undone.',
      confirmText: lang === 'zh' ? '删除' : 'Delete',
      cancelText: lang === 'zh' ? '取消' : 'Cancel',
      tone: 'danger'
    })
    if (!confirmed) return
    practiceDeletionIdsRef.current.add(recordId)
    setPracticeError(null)
    try {
      deletePracticeRecord(book.id, recordId)
      await flushPendingStoreWrites()
      const updatedBook = getBook(book.id)
      if (updatedBook) setBook(updatedBook)
    } catch (error) {
      const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
      if (persistedBook) setBook(persistedBook)
      logger.error('Practice record deletion failed:', error)
      setPracticeError(lang === 'zh'
        ? '练习记录删除失败，原记录已恢复。请稍后重试。'
        : 'The practice record could not be deleted and was restored. Please try again.')
    } finally {
      practiceDeletionIdsRef.current.delete(recordId)
    }
  }

  /**
   * 统一写入笔记：站内划线、手工笔记和外部导入都走同一条持久化路径，
   * 保证失败时能回滚到持久化后的真实数据。
   */
  const persistNoteRecords = async (nextRecords: NoteRecord[], failureMessage: string): Promise<boolean> => {
    if (noteMutationInFlightRef.current) return false
    noteMutationInFlightRef.current = true
    setNoteSaving(true)
    setNoteError(null)
    try {
      updateBook(book.id, { noteRecords: nextRecords })
      await flushPendingStoreWrites()
      const persistedBook = getBook(book.id)
      if (persistedBook) setBook(persistedBook)
      setNoteRecords(persistedBook?.noteRecords || nextRecords)
      return true
    } catch (error) {
      const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
      if (persistedBook) {
        setBook(persistedBook)
        setNoteRecords(persistedBook.noteRecords || [])
      }
      logger.error('Note save failed:', error)
      setNoteError(failureMessage)
      return false
    } finally {
      noteMutationInFlightRef.current = false
      setNoteSaving(false)
    }
  }

  /** 站内阅读选中原文后的划线 / 划线笔记，保留出处用于后续 AI 佐证。 */
  const handleReaderHighlight = async (draft: ReaderHighlightDraft): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能保存划线，并用于费曼练习与 AI 分析。' : 'Sign in to save highlights for Feynman practice and AI analysis.')
      return false
    }
    const quote = draft.quote.trim()
    if (!quote) return false
    if (noteMutationInFlightRef.current) return false
    const latestRecords = getBook(book.id)?.noteRecords || noteRecords
    const tags = normalizeNoteTags(draft.tags)
    const newRecord: NoteRecord = {
      id: createLocalId(),
      type: 'note',
      content: draft.note.trim() || quote,
      quote,
      ...(draft.chapterIndex !== undefined ? { chapterIndex: draft.chapterIndex } : {}),
      ...(draft.chapterTitle ? { chapterTitle: draft.chapterTitle } : {}),
      ...(draft.offset !== undefined && Number.isFinite(draft.offset)
        ? { offset: Math.max(0, Math.floor(draft.offset)) }
        : {}),
      ...(draft.color ? { color: draft.color } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      source: 'reading',
      createdAt: Date.now()
    }
    return persistNoteRecords([...latestRecords, newRecord], lang === 'zh'
      ? '划线保存失败，请稍后重试。'
      : 'The highlight could not be saved. Please try again.')
  }

  /** 阅读器里修改划线的备注与颜色，外部导入的划线同样可以在这里管理。 */
  const handleReaderHighlightUpdate = async (id: string, patch: ReaderHighlightPatch): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能修改划线。' : 'Sign in to edit highlights.')
      return false
    }
    if (noteMutationInFlightRef.current) return false
    const latestRecords = getBook(book.id)?.noteRecords || noteRecords
    const note = (patch.note ?? '').trim()
    const nextRecords: NoteRecord[] = latestRecords.map(record => {
      if (record.id !== id) return record
      const updated: NoteRecord = { ...record }
      if (patch.note !== undefined) updated.content = note || record.quote || record.content
      if (patch.color) updated.color = patch.color
      if (patch.tags !== undefined) {
        const tags = normalizeNoteTags(patch.tags)
        if (tags.length > 0) updated.tags = tags
        else delete updated.tags
      }
      return updated
    })
    return persistNoteRecords(nextRecords, lang === 'zh'
      ? '划线更新失败，请稍后重试。'
      : 'The highlight could not be updated. Please try again.')
  }

  const handleReaderHighlightDelete = async (id: string): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能删除划线。' : 'Sign in to delete highlights.')
      return false
    }
    if (noteMutationInFlightRef.current) return false
    const latestRecords = getBook(book.id)?.noteRecords || noteRecords
    return persistNoteRecords(latestRecords.filter(record => record.id !== id), lang === 'zh'
      ? '划线删除失败，原划线已恢复。请稍后重试。'
      : 'The highlight could not be deleted and was restored. Please try again.')
  }

  /** 书签与划线共用同一条持久化路径，写入失败时回滚到持久化后的真实数据。 */
  const persistBookmarks = async (nextBookmarks: BookBookmark[], failureMessage: string): Promise<boolean> => {
    if (bookmarkMutationInFlightRef.current) return false
    bookmarkMutationInFlightRef.current = true
    try {
      updateBook(book.id, { bookmarks: nextBookmarks })
      await flushPendingStoreWrites()
      const persistedBook = getBook(book.id)
      if (persistedBook) setBook(persistedBook)
      return true
    } catch (error) {
      const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
      if (persistedBook) setBook(persistedBook)
      logger.error('Bookmark save failed:', error, failureMessage)
      return false
    } finally {
      bookmarkMutationInFlightRef.current = false
    }
  }

  /** 阅读器添加书签：只保存位置与摘要，不复制原文。 */
  const handleReaderBookmarkSave = async (draft: ReaderBookmarkDraft): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能保存书签，并在其他设备查看。' : 'Sign in to save bookmarks across devices.')
      return false
    }
    if (bookmarkMutationInFlightRef.current) return false
    const latestBookmarks = getBook(book.id)?.bookmarks || book.bookmarks || []
    if (latestBookmarks.length >= MAX_BOOKMARKS_PER_BOOK) return false
    const snippet = (draft.snippet || '').trim().slice(0, 300)
      || (draft.chapterTitle || '').slice(0, 300)
      || (lang === 'zh' ? '阅读位置' : 'Reading position')
    const label = (draft.label || '').trim().slice(0, 500)
    const bookmark: BookBookmark = {
      id: createLocalId(),
      chapterIndex: Number.isFinite(draft.chapterIndex) ? Math.max(-1, Math.floor(draft.chapterIndex)) : -1,
      offset: Number.isFinite(draft.offset) ? Math.max(0, Math.floor(draft.offset)) : 0,
      ...(draft.chapterTitle ? { chapterTitle: draft.chapterTitle.slice(0, 200) } : {}),
      snippet,
      ...(label ? { label } : {}),
      color: draft.color || DEFAULT_HIGHLIGHT_COLOR,
      createdAt: Date.now()
    }
    return persistBookmarks([...latestBookmarks, bookmark], lang === 'zh'
      ? '书签保存失败，请稍后重试。'
      : 'The bookmark could not be saved. Please try again.')
  }

  const handleReaderBookmarkUpdate = async (id: string, patch: ReaderBookmarkPatch): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能修改书签。' : 'Sign in to edit bookmarks.')
      return false
    }
    if (bookmarkMutationInFlightRef.current) return false
    const latestBookmarks = getBook(book.id)?.bookmarks || book.bookmarks || []
    const nextBookmarks: BookBookmark[] = latestBookmarks.map(bookmark => {
      if (bookmark.id !== id) return bookmark
      const updated: BookBookmark = { ...bookmark }
      if (patch.label !== undefined) {
        const label = patch.label.trim().slice(0, 500)
        if (label) updated.label = label
        else delete updated.label
      }
      if (patch.color) updated.color = patch.color
      return updated
    })
    return persistBookmarks(nextBookmarks, lang === 'zh'
      ? '书签更新失败，请稍后重试。'
      : 'The bookmark could not be updated. Please try again.')
  }

  const handleReaderBookmarkDelete = async (id: string): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能删除书签。' : 'Sign in to delete bookmarks.')
      return false
    }
    if (bookmarkMutationInFlightRef.current) return false
    const latestBookmarks = getBook(book.id)?.bookmarks || book.bookmarks || []
    return persistBookmarks(latestBookmarks.filter(bookmark => bookmark.id !== id), lang === 'zh'
      ? '书签删除失败，原书签已恢复。请稍后重试。'
      : 'The bookmark could not be deleted and was restored. Please try again.')
  }

  /** 「我的笔记」里的书签删除入口，带动写入状态，避免重复点击。 */
  const handleBookmarkDeleteFromNotes = async (id: string) => {
    if (bookmarkSaving) return
    const confirmed = await showAppConfirm({
      title: lang === 'zh' ? '删除书签' : 'Delete bookmark',
      message: lang === 'zh' ? '确定删除这个阅读书签吗？' : 'Delete this reading bookmark?',
      confirmText: lang === 'zh' ? '删除' : 'Delete',
      cancelText: lang === 'zh' ? '取消' : 'Cancel',
      tone: 'danger'
    })
    if (!confirmed) return
    setBookmarkSaving(true)
    try {
      await handleReaderBookmarkDelete(id)
    } finally {
      setBookmarkSaving(false)
    }
  }

  /** 在无原文书籍的阅读页直接导入电子书文件，挂载原文与章节索引。 */
  const handleImportBookDocument = async (file: File): Promise<boolean> => {
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能导入电子书原文。' : 'Sign in to import source text.')
      return false
    }
    const parsed = await parseDocument(file)
    if (!parsed.content.trim()) return false
    let chapters: BookChapter[] | undefined
    if (parsed.chapters && parsed.chapters.length > 0) {
      let cursor = 0
      chapters = parsed.chapters.map(chapter => {
        const block = `${chapter.title}\n\n${chapter.content}`
        const entry: BookChapter = {
          title: chapter.title,
          start: cursor,
          length: block.length,
          ...(chapter.level ? { level: chapter.level } : {})
        }
        cursor += block.length + 2
        return entry
      })
    }
    updateBook(book.id, {
      documentContent: parsed.content,
      ...(chapters ? { chapters } : {})
    })
    await flushPendingStoreWrites()
    const updatedBook = getBook(book.id)
    if (updatedBook) setBook(updatedBook)
    return true
  }

  const handleSaveNote = async () => {
    if (noteMutationInFlightRef.current) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能保存笔记。' : 'Sign in to save notes.')
      return
    }
    if (!newNote.trim()) return
    if (newNote.length > MAX_NOTE_LENGTH) {
      setNoteError(lang === 'zh'
        ? `单条笔记不能超过 ${MAX_NOTE_LENGTH.toLocaleString()} 个字符。`
        : `A note cannot exceed ${MAX_NOTE_LENGTH.toLocaleString()} characters.`)
      return
    }
    const latestRecords = getBook(book.id)?.noteRecords || noteRecords
    const newRecord: NoteRecord = {
      id: createLocalId(),
      type: 'note',
      content: newNote.trim(),
      phaseId: LEARNING_PHASES[currentPhase]?.id,
      source: 'manual',
      createdAt: Date.now()
    }
    const saved = await persistNoteRecords([...latestRecords, newRecord], lang === 'zh'
      ? '笔记保存失败，输入内容已保留，请稍后重试。'
      : 'The note could not be saved. Your input was kept; please try again.')
    if (saved) setNewNote('')
  }

  const beginEditNote = (note: NoteRecord) => {
    setEditingNoteId(note.id)
    const noteBody = note.quote && note.content.trim() === note.quote.trim() ? '' : note.content
    setEditingNoteContent(noteBody)
    setEditingNoteColor(note.color || DEFAULT_HIGHLIGHT_COLOR)
    setNoteError(null)
  }

  const cancelEditNote = () => {
    setEditingNoteId(null)
    setEditingNoteContent('')
  }

  const handleSaveEditNote = async (note: NoteRecord) => {
    if (noteMutationInFlightRef.current) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能修改笔记。' : 'Sign in to edit notes.')
      return
    }
    const trimmed = editingNoteContent.trim()
    if (!trimmed && !note.quote) {
      setNoteError(lang === 'zh' ? '笔记内容不能为空。' : 'Note content cannot be empty.')
      return
    }
    if (trimmed.length > MAX_NOTE_LENGTH) {
      setNoteError(lang === 'zh'
        ? `单条笔记不能超过 ${MAX_NOTE_LENGTH.toLocaleString()} 个字符。`
        : `A note cannot exceed ${MAX_NOTE_LENGTH.toLocaleString()} characters.`)
      return
    }
    const latestRecords = getBook(book.id)?.noteRecords || noteRecords
    const nextRecords = latestRecords.map(record => {
      if (record.id !== note.id) return record
      return {
        ...record,
        content: trimmed || record.quote || record.content,
        ...(record.quote || record.color ? { color: editingNoteColor } : {})
      }
    })
    const saved = await persistNoteRecords(nextRecords, lang === 'zh'
      ? '笔记更新失败，请稍后重试。'
      : 'The note could not be updated. Please try again.')
    if (saved) cancelEditNote()
  }

  const handleDeleteNote = async (noteId: string) => {
    if (noteMutationInFlightRef.current) return
    if (!isAuthenticated) {
      requestLogin(lang === 'zh' ? '登录后才能删除笔记。' : 'Sign in to delete notes.')
      return
    }
    const confirmed = await showAppConfirm({
      title: lang === 'zh' ? '删除笔记' : 'Delete note',
      message: lang === 'zh' ? '确定删除这条笔记或划线吗？删除后无法撤销。' : 'Delete this note or highlight? This cannot be undone.',
      confirmText: lang === 'zh' ? '删除' : 'Delete',
      cancelText: lang === 'zh' ? '取消' : 'Cancel',
      tone: 'danger'
    })
    if (!confirmed) return
    const latestRecords = getBook(book.id)?.noteRecords || noteRecords
    const deleted = await persistNoteRecords(latestRecords.filter(record => record.id !== noteId), lang === 'zh'
      ? '笔记删除失败，原笔记已恢复。请稍后重试。'
      : 'The note could not be deleted and was restored. Please try again.')
    if (deleted && editingNoteId === noteId) cancelEditNote()
  }

  const handleBookUpdate = () => {
    // 重新获取 book 数据以更新状态
    const updatedBook = getBook(book.id)
    if (updatedBook) {
      setBook(updatedBook)
    }
  }
  
  // 点击教学模拟卡片，跳转并展开记录
  const handleTeachingCardClick = () => {
    if (practiceRecords.length > 0) {
      setShowPracticeHistory(true)
      setTimeout(() => {
        practiceHistoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }, 100)
    }
  }
  
  // 点击角色问答卡片，跳转并展开记录
  const handleQACardClick = () => {
    if (book.qaPracticeRecords && book.qaPracticeRecords.length > 0) {
      setQaShowHistory(true)
      setTimeout(() => {
        qaHistoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }, 100)
    }
  }

  const phase = LEARNING_PHASES[currentPhase]
  const practiceRecords = book.practiceRecords || []
  const practiceHistoryText = practiceRecords
    .slice()
    .reverse()
    .map((record, index) => [
      `${lang === 'zh' ? '实践记录' : 'Practice Record'} ${index + 1}`,
      `${lang === 'zh' ? '得分' : 'Score'}: ${record.scores.overall}`,
      `${lang === 'zh' ? '教学输出' : 'Teaching Output'}:\n${record.content}`,
      `${lang === 'zh' ? 'AI 点评' : 'AI Review'}:\n${record.aiReview}`
    ].join('\n\n'))
    .join('\n\n---\n\n')
  const completedPhaseCount = clampCompletedPhaseCount(book.currentPhase, LEARNING_PHASES.length)
  const practiceComplete = book.bestScore >= 60

  /** 「我的笔记」的标签建议与筛选口径，与阅读器里的标签规则保持同一套。 */
  const noteTagOptions = (() => {
    const tags: string[] = []
    const seen = new Set<string>()
    noteRecords.forEach(record => {
      normalizeNoteTags(record.tags).forEach(tag => {
        const key = tag.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        tags.push(tag)
      })
    })
    return tags.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  })()
  const visibleNoteRecords = noteRecords.filter(record => {
    if (noteSourceFilter === 'reading' && record.source !== 'reading') return false
    if (noteSourceFilter === 'import' && record.source !== 'import') return false
    if (noteSourceFilter === 'manual' && (record.source === 'reading' || record.source === 'import')) return false
    if (noteTagFilter) {
      const tags = normalizeNoteTags(record.tags)
      if (!tags.some(tag => tag.toLowerCase() === noteTagFilter.toLowerCase())) return false
    }
    return true
  })
  const bookBookmarks = book.bookmarks || []
  const bookSelectionSource = (text: string) => createSelectionSource(
    { kind: 'book', bookId: book.id },
    `《${book.name}》`,
    text
  )
  const phaseSelectionSource = phase ? (text: string) => createSelectionSource(
    { kind: 'phase', bookId: book.id, phaseId: phase.id },
    `《${book.name}》· ${t(lang, `phases.${phase.id}.title`)}`,
    text
  ) : bookSelectionSource
  const practiceSelectionSource = (recordId: string) => (text: string) => createSelectionSource(
    { kind: 'practice', bookId: book.id, recordId },
    `《${book.name}》· ${lang === 'zh' ? '费曼实践' : 'Feynman practice'}`,
    text
  )
  const noteSelectionSource = (record: NoteRecord) => (text: string) => createSelectionSource(
    { kind: 'note', bookId: book.id, recordId: record.id },
    record.chapterTitle || `《${book.name}》· ${lang === 'zh' ? '我的笔记' : 'My notes'}`,
    text
  )
  const bookmarkSelectionSource = (bookmark: BookBookmark) => (text: string) => createSelectionSource(
    { kind: 'bookmark', bookId: book.id, recordId: bookmark.id, offset: bookmark.offset },
    bookmark.chapterTitle || `《${book.name}》· ${lang === 'zh' ? '书签' : 'Bookmark'}`,
    text
  )

  return (
    <SelectableContent
      className={styles.workspace}
      lang={lang}
      source={bookSelectionSource}
      onSaveSelection={handleQuoteSelected}
      saveLabel={lang === 'zh' ? '加入金句' : 'Save quote'}
    >
      <div data-reading-source-kind="book" data-reading-source-id={book.id}>
      {/* Compact Sticky Reading Header */}
      <div className={styles.readingHeader}>
        <div className={styles.bookHeader}>
          <div className={styles.bookTitleWrap}>
            <h1 className={`${styles.bookTitle} truncate`} title={`《${book.name}》`}>《{book.name}》</h1>
            {practiceComplete && book.bestScore > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--status-success-border,rgba(22,163,74,0.3))] bg-[var(--status-success-bg,rgba(22,163,74,0.1))] px-2 py-0.5 text-xs font-semibold text-[var(--status-success-fg,#15803d)]">
                <AppIcon name="success" size={13} />
                {book.bestScore}{lang === 'zh' ? '分' : ' pts'} · {t(lang, 'practice.passed')}
              </span>
            )}
          </div>
          <div
            ref={readingTabsRef}
            className={styles.modeSelector}
            role="group"
            aria-label={lang === 'zh' ? '阅读与学习' : 'Reading and learning'}
            style={{ '--active-mode': readingModes.findIndex(mode => mode.key === activeTab) } as CSSProperties}
          >
            {readingModes.map(mode => (
              <button
                type="button"
                key={mode.key}
                data-testid={`reading-tab-${mode.key}`}
                aria-label={mode[lang][0]}
                aria-pressed={activeTab === mode.key}
                onClick={() => handleTabChange(mode.key)}
                className={styles.modeButton}
              >
                <AppIcon name={mode.icon} size={15} className="hidden lg:block" />
                <span className="whitespace-nowrap sm:hidden">{mode[lang][1]}</span>
                <span className="hidden whitespace-nowrap sm:inline">{mode[lang][0]}</span>
              </button>
            ))}
          </div>
          <div className={styles.bookActions}>
            <button onClick={() => setShowBookOrganizer(true)} className="btn-secondary flex min-h-9 items-center gap-1.5 !px-3 !py-1.5 text-xs">
              <AppIcon name="bookMarked" tone="violet" size={15} />
              {lang === 'zh' ? '整理' : 'Organize'}
            </button>
            <button onClick={onBack} className={`btn-secondary flex min-h-9 items-center gap-1.5 !px-3 !py-1.5 text-xs ${styles.bookBack}`}>
              <AppIcon name="arrowLeft" size={15} />{t(lang, 'reading.changeBook')}
            </button>
          </div>
        </div>
        {(book.isSample || metadataEnrichmentStatus !== 'idle') && (
          <div className={styles.bookMetaStrip}>
            {book.isSample && (
              <span className="text-[var(--accent)]">
                {lang === 'zh' ? '系统示例学习档案 · 不计入个人学习记录' : 'System sample learning record · separate from your personal records'}
              </span>
            )}
            {metadataEnrichmentStatus === 'loading' && (
              <span className="inline-flex items-center gap-1.5 text-[var(--accent)]">
                <AppIcon name="refresh" tone="blue" size={13} className="animate-spin" />
                {lang === 'zh' ? '正在自动补全作者、简介和标签' : 'Completing author, summary, and tags'}
              </span>
            )}
            {metadataEnrichmentStatus === 'error' && (
              <span className="inline-flex items-center gap-1.5 text-[var(--status-warning-fg,#b45309)]">
                <AppIcon name="alert" tone="amber" size={13} />
                {lang === 'zh' ? '书籍信息自动补全未完成，可稍后重新进入或在书架编辑' : 'Book details were not completed; reopen the book later or edit them on the bookshelf'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Reader Tab：原文阅读 + 划线；这些记录可增强费曼练习，但不是前置条件。 */}
      {activeTab === 'reader' && (
        <div className={styles.modeContent}>
          <h2 className="sr-only">{lang === 'zh' ? '阅读原文' : 'Read the source'}</h2>
          <BookReader
            book={book}
            lang={lang}
            onSaveHighlight={handleReaderHighlight}
            onUpdateHighlight={handleReaderHighlightUpdate}
            onDeleteHighlight={handleReaderHighlightDelete}
            onSaveBookmark={handleReaderBookmarkSave}
            onUpdateBookmark={handleReaderBookmarkUpdate}
            onDeleteBookmark={handleReaderBookmarkDelete}
            focusChapterIndex={readerFocusChapter}
            focusOffset={readerFocusOffset}
            onProgressSaved={handleBookUpdate}
            onPracticeSelection={selection => setQuickPractice({ selection })}
            onImportDocument={handleImportBookDocument}
          />
        </div>
      )}

      {/* Phase Tab */}
      {activeTab === 'phase' && (
        <div className={styles.modeContent}>
          {/* 如果还没开始分析，显示开始按钮 */}
          {Object.keys(responses).length === 0 && !analysisRunning && (
            <div className="card text-center py-16">
              <AppIcon name="library" tone="blue" size={56} className="mx-auto mb-4" />
              <h3 className="text-xl font-bold mb-2">
                {lang === 'zh' ? '开始深度学习' : 'Start Deep Learning'}
              </h3>
              <p className="text-[var(--text-secondary)] mb-6">
                {lang === 'zh' 
                  ? 'AI 将从6个维度深度分析这本书，帮助你全面理解' 
                  : 'AI will analyze this book from 6 dimensions'}
              </p>
              <button
                onClick={needsAiConfiguration ? onOpenSettings : handleAnalyzeAll}
                disabled={analysisRunning || (!needsAiConfiguration && !client)}
                className="btn-primary inline-flex items-center justify-center gap-2 text-lg px-8 py-4"
              >
                <AppIcon name={needsAiConfiguration ? 'key' : 'sparkles'} size={20} />
                {needsAiConfiguration
                  ? (lang === 'zh' ? '配置 TokenDance，开始分析' : 'Set up TokenDance to analyze')
                  : client
                    ? (lang === 'zh' ? '开始 AI 深度分析' : 'Start AI Analysis')
                    : (lang === 'zh' ? '正在准备 AI...' : 'Preparing AI...')}
              </button>
              {needsAiConfiguration && (
                <p className="mt-3 text-sm text-[var(--text-secondary)]">
                  {lang === 'zh' ? '只在生成新内容时需要；已保存的学习记录仍可直接查看。' : 'Only new AI work needs setup; saved learning records remain available.'}
                </p>
              )}
            </div>
          )}

          {visibleAnalysisError && (
            <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--status-danger-border,rgba(220,38,38,0.4))] bg-[var(--status-danger-bg,rgba(220,38,38,0.1))] p-4 text-sm text-[var(--status-danger-fg,#b91c1c)]">
              <span>{visibleAnalysisError}</span>
              <div className="flex gap-2">
                {(missingApiKey || aiConsentRequired || apiKeyInvalid || visibleAnalysisError.includes('TokenDance')) && (
                  <button onClick={onOpenSettings} className="btn-secondary text-sm py-2">
                    {lang === 'zh' ? '前往设置' : 'Open Settings'}
                  </button>
                )}
                {client && Object.keys(responses).length < LEARNING_PHASES.length && !aiConsentRequired && !apiKeyInvalid && (
                  <button onClick={handleAnalyzeAll} disabled={loading} className="btn-secondary text-sm py-2">
                    {lang === 'zh' ? '重试缺失阶段' : 'Retry Missing Phases'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 分析中显示金句 */}
          {analysisRunning && Object.keys(responses).length < LEARNING_PHASES.length && (
            <div className="card">
              <div className="mb-6 p-4 bg-[var(--status-warning-bg,rgba(217,119,6,0.1))] border border-[var(--status-warning-border,rgba(217,119,6,0.3))] rounded-xl">
                <p className="flex items-center justify-center gap-2 text-[var(--status-warning-fg,#b45309)] text-sm font-medium text-center">
                  <AppIcon name="alert" size={17} />{lang === 'zh'
                    ? '正在后台分析，可切换页面；返回后会自动恢复进度'
                    : 'Analysis is running in the background. You can switch pages and return to resume.'}
                </p>
              </div>
              
              <LoadingQuotes lang={lang} quotes={quotes} />
              
              <div className="mt-6 text-center">
                <p className="text-sm text-[var(--text-secondary)]">
                  {lang === 'zh' 
                    ? `正在分析中... 已完成 ${Object.keys(responses).length}/${LEARNING_PHASES.length} 个阶段` 
                    : `Analyzing... ${Object.keys(responses).length}/${LEARNING_PHASES.length} phases completed`}
                </p>
                <div className="mt-3 progress-bar">
                  <div className="progress-fill" style={{ width: `${(Object.keys(responses).length / LEARNING_PHASES.length) * 100}%` }} />
                </div>
              </div>
            </div>
          )}

          {/* 已有分析结果，显示阶段选择器和内容 */}
          {Object.keys(responses).length > 0 && (
            <>
              {/* Phase Selector */}
              <div ref={phaseProgressRef} className="card mb-6 scroll-mt-24">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold">{lang === 'zh' ? '学习进度' : 'Learning Progress'}</h3>
                  <span className="text-sm text-[var(--text-secondary)]">
                    {completedPhaseCount} / {LEARNING_PHASES.length}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {LEARNING_PHASES.map((p, idx) => (
                    <button
                      key={p.id}
                      onClick={() => handlePhaseChange(idx)}
                      disabled={!responses[p.id]}
                      aria-label={lang === 'zh'
                        ? `第 ${idx + 1} 阶段：${t(lang, `phases.${p.id}.title`)}`
                        : `Phase ${idx + 1}: ${t(lang, `phases.${p.id}.title`)}`}
                      className={`flex min-w-0 min-h-[92px] flex-col items-center justify-start rounded-xl p-2.5 transition-all sm:p-3 ${
                        idx === currentPhase 
                          ? 'bg-[var(--accent)] text-[var(--mac-on-accent,#fff)] scale-105' 
                          : responses[p.id]
                            ? 'bg-[var(--bg-secondary)] hover:bg-[var(--border)]' 
                            : 'bg-[var(--bg-secondary)] opacity-30 cursor-not-allowed'
                      }`}
                    >
                      <AppIcon name={phaseIconNames[p.id]} tone={idx === currentPhase ? 'inherit' : phaseIconTones[p.id]} size={22} className="mb-1" />
                      <span className="min-w-0 max-w-full break-words text-center text-xs leading-4">{t(lang, `phases.${p.id}.subtitle`)}</span>
                      {responses[p.id] && isPhaseCompleted(idx, completedPhaseCount) && <AppIcon name="success" tone={idx === currentPhase ? 'inherit' : 'green'} size={14} className="mt-1" />}
                      {responses[p.id] && !isPhaseCompleted(idx, completedPhaseCount) && <AppIcon name="circle" tone={idx === currentPhase ? 'inherit' : 'amber'} size={13} className="mt-1" />}
                    </button>
                  ))}
                </div>
                <div className="mt-4 progress-bar">
                  <div className="progress-fill" style={{ width: `${(completedPhaseCount / LEARNING_PHASES.length) * 100}%` }} />
                </div>
                
                {analyzingInBackground && (
                  <div className="mt-4 text-center">
                    <p className="inline-flex items-center gap-1.5 text-xs text-[var(--status-warning-fg,#b45309)]">
                      <AppIcon name="refresh" tone="amber" size={14} className="animate-spin" />
                      {lang === 'zh' ? '后台分析中，你可以自由浏览已完成的阶段' : 'Analyzing in background, feel free to browse'}
                    </p>
                  </div>
                )}
              </div>

              {/* Phase Content */}
              {phase && responses[phase.id] && (
                <div
                  ref={phaseContentRef}
                  className="card scroll-mt-24"
                  data-reading-source-kind="phase"
                  data-reading-source-id={phase.id}
                >
                  <div className="flex items-center gap-3 mb-2">
                    <AppIcon name={phaseIconNames[phase.id]} tone={phaseIconTones[phase.id]} size={28} />
                    <div>
                      <h2 className="text-xl font-bold">{t(lang, `phases.${phase.id}.title`)}</h2>
                      <p className="text-[var(--text-secondary)] text-sm">{t(lang, `phases.${phase.id}.subtitle`)}</p>
                    </div>
                  </div>
                  <p className="text-[var(--text-secondary)] mb-6 pl-12">{t(lang, `phases.${phase.id}.desc`)}</p>

                  {/* 检查是否可以查看内容 */}
                  {isPhaseUnlocked(currentPhase, completedPhaseCount) ? (
                    <>
                  <PhaseResult
                        key={currentPhase}
                        content={responses[phase.id]}
                        documentContent={book.documentContent}
                        lang={lang}
                        onExpandAll={() => scrollToReadingAnchor(phaseProgressRef)}
                        onQuoteSelected={handleQuoteSelected}
                        selectionSource={phaseSelectionSource}
                  />

                      {/* 每个阶段都显示完成按钮 */}
                      {isPhaseCompleted(currentPhase, completedPhaseCount) ? (
                        <div className="mt-6 space-y-3">
                          <div className="text-center py-3 bg-[var(--status-success-bg,rgba(22,163,74,0.1))] border border-[var(--status-success-border,rgba(22,163,74,0.3))] rounded-xl">
                            <span className="inline-flex items-center gap-2 text-[var(--status-success-fg,#15803d)] font-medium"><AppIcon name="success" size={17} />{lang === 'zh' ? '已完成此阶段' : 'Phase Completed'}</span>
                          </div>
                          <button
                            type="button"
                            onClick={handleNextPhase}
                            className="btn-primary flex min-h-11 w-full items-center justify-center gap-2"
                          >
                            <AppIcon name="arrowRight" size={18} />
                            {currentPhase < LEARNING_PHASES.length - 1
                              ? (lang === 'zh'
                                  ? `下一阶段：${t(lang, `phases.${LEARNING_PHASES[currentPhase + 1].id}.title`)}`
                                  : `Next phase: ${t(lang, `phases.${LEARNING_PHASES[currentPhase + 1].id}.title`)}`)
                              : (lang === 'zh' ? '进入费曼实践' : 'Continue to Feynman Practice')}
                          </button>
                        </div>
                      ) : (
                        // 当前进度的阶段，可以点击完成
                        <button
                          onClick={handleCompletePhase}
                          disabled={savingProgress}
                          className="mt-6 w-full btn-primary flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <AppIcon name={currentPhase < LEARNING_PHASES.length - 1 ? 'check' : 'arrowRight'} size={18} />
                          {savingProgress
                            ? (lang === 'zh' ? '保存中...' : 'Saving...')
                            : currentPhase < LEARNING_PHASES.length - 1
                            ? (lang === 'zh' ? '完成此阶段，进入下一步' : 'Complete & Next')
                            : (lang === 'zh' ? '完成学习，去实践' : 'Complete & Practice')}
                        </button>
                      )}
                    </>
                  ) : (
                    // 未到达的阶段，显示锁定提示
                    <div className="text-center py-16">
                      <AppIcon name="lock" tone="muted" size={56} className="mx-auto mb-4" />
                      <p className="text-[var(--text-secondary)] text-lg mb-2">
                        {lang === 'zh' ? '此阶段尚未解锁' : 'This Phase is Locked'}
                      </p>
                      <p className="text-sm text-[var(--text-secondary)]">
                        {lang === 'zh' 
                          ? '请先完成前面的阶段才能查看此内容' 
                          : 'Complete previous phases to unlock this content'}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Practice Tab */}
      {activeTab === 'practice' && (
        <div className={`${styles.modeContent} space-y-6`}>
          <section className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-5">
            <div>
              <h2 className="font-semibold">{lang === 'zh' ? '从一个知识点开始' : 'Start with one idea'}</h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">{lang === 'zh' ? '选一条笔记，用几句话讲讲理解，再逐轮追问与修正。' : 'Choose a note, explain it in a few sentences, then explore and refine it.'}</p>
            </div>
            <button type="button" onClick={() => setQuickPractice({})} className="btn-primary min-h-11 gap-2">
              <AppIcon name="graduation" size={18} />
              {lang === 'zh' ? '讲清一个知识点' : 'Explain one idea'}
            </button>
          </section>
          {/* 成绩概览卡片 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* 教学模拟成绩 */}
            <div 
              onClick={handleTeachingCardClick}
              className={`card border-2 border-[var(--accent)]/25 bg-gradient-to-br from-[var(--accent)]/10 to-[var(--accent-secondary)]/8 transition-all ${
                practiceRecords.length > 0 ? 'cursor-pointer hover:border-[var(--accent)]/55 hover:shadow-lg hover:scale-[1.02]' : ''
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <AppIcon name="graduation" tone="blue" size={24} />
                  <h3 className="font-bold">{lang === 'zh' ? '教学模拟' : 'Teaching'}</h3>
                </div>
                {practiceRecords.length > 0 && (
                  <span className="text-xs text-[var(--text-secondary)]">
                    {practiceRecords.length} {lang === 'zh' ? '次记录' : 'records'}
                  </span>
                )}
              </div>
              
              {practiceRecords.length > 0 ? (
                <div className="flex items-center justify-between">
                  <div>
                    <div className="mb-1 text-3xl font-bold text-[var(--accent)]">
                      {Math.max(...practiceRecords.map(r => r.scores.overall))}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {lang === 'zh' ? '最高分' : 'Best Score'}
                    </div>
                  </div>
                  <div className={`px-4 py-2 rounded-xl font-bold border ${
                    Math.max(...practiceRecords.map(r => r.scores.overall)) >= 60
                      ? 'bg-[var(--status-success-bg,rgba(22,163,74,0.14))] text-[var(--status-success-fg,#15803d)] border-[var(--status-success-border,rgba(22,163,74,0.35))]'
                      : 'bg-[var(--status-warning-bg,rgba(217,119,6,0.14))] text-[var(--status-warning-fg,#b45309)] border-[var(--status-warning-border,rgba(217,119,6,0.35))]'
                  }`}>
                    {Math.max(...practiceRecords.map(r => r.scores.overall)) >= 60
                      ? (lang === 'zh' ? '已通过' : 'Passed')
                      : (lang === 'zh' ? '未通过' : 'Not Passed')}
                  </div>
                </div>
              ) : (
                <div className="text-center py-4 text-[var(--text-secondary)]">
                  <AppIcon name="note" tone="blue" size={36} className="mx-auto mb-2" />
                  <div className="text-sm">{lang === 'zh' ? '还没有记录' : 'No records yet'}</div>
                </div>
              )}
              
              {practiceRecords.length > 0 && (
                <div className="mt-3 border-t border-[var(--accent)]/20 pt-3 text-center">
                  <span className="text-xs text-[var(--accent)]">
                    <span className="inline-flex items-center gap-1">{lang === 'zh' ? '点击查看详细记录' : 'Click to view details'}<AppIcon name="arrowRight" size={13} /></span>
                  </span>
                </div>
              )}
            </div>

            {/* 角色问答成绩 */}
            <div 
              onClick={handleQACardClick}
              className={`card bg-gradient-to-br from-green-500/10 to-teal-500/10 border-2 border-green-500/30 transition-all ${
                book.qaPracticeRecords && book.qaPracticeRecords.length > 0 ? 'cursor-pointer hover:border-green-500/60 hover:shadow-lg hover:scale-[1.02]' : ''
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <AppIcon name="message" tone="green" size={24} />
                  <h3 className="font-bold">{lang === 'zh' ? '角色问答' : 'Q&A'}</h3>
                </div>
                {book.qaPracticeRecords && book.qaPracticeRecords.length > 0 && (
                  <span className="text-xs text-[var(--text-secondary)]">
                    {book.qaPracticeRecords.length} {lang === 'zh' ? '次记录' : 'records'}
                  </span>
                )}
              </div>
              
              {book.qaPracticeRecords && book.qaPracticeRecords.length > 0 ? (
                (() => {
                  const latestRecord = book.qaPracticeRecords[book.qaPracticeRecords.length - 1]
                  const latestRecordPassed = isQAPracticeRecordComplete(latestRecord)
                  const answeredQuestions = latestRecord.questions.filter(q => q.score !== undefined)
                  const passedQuestions = latestRecord.questions.filter(q => q.passed)
                  const avgScore = answeredQuestions.length > 0
                    ? Math.round(answeredQuestions.reduce((sum, q) => sum + (q.score || 0), 0) / answeredQuestions.length)
                    : 0
                  
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <div>
                          {latestRecordPassed ? (
                            <div className="text-3xl font-bold text-[var(--status-success-fg,#15803d)] mb-1">{avgScore}</div>
                          ) : (
                            <div className="text-3xl font-bold text-[var(--status-warning-fg,#b45309)] mb-1">
                              {passedQuestions.length} / {latestRecord.questions.length}
                            </div>
                          )}
                          <div className="text-xs text-[var(--text-secondary)]">
                            {latestRecordPassed
                              ? (lang === 'zh' ? '最新平均分' : 'Latest Avg')
                              : (lang === 'zh' ? '已通过问题' : 'Questions passed')}
                          </div>
                        </div>
                        <div className={`px-4 py-2 rounded-xl font-bold border ${
                          latestRecordPassed
                            ? 'bg-[var(--status-success-bg,rgba(22,163,74,0.14))] text-[var(--status-success-fg,#15803d)] border-[var(--status-success-border,rgba(22,163,74,0.35))]'
                            : 'bg-[var(--status-warning-bg,rgba(217,119,6,0.14))] text-[var(--status-warning-fg,#b45309)] border-[var(--status-warning-border,rgba(217,119,6,0.35))]'
                        }`}>
                          {latestRecordPassed
                            ? (lang === 'zh' ? '已通过' : 'Passed')
                            : (lang === 'zh' ? '未通过' : 'Not Passed')}
                        </div>
                      </div>
                      <div className="mt-3 pt-3 border-t border-[var(--status-success-border,rgba(22,163,74,0.25))] text-center">
                        <span className="text-xs font-medium text-[var(--status-success-fg,#15803d)]">
                          <span className="inline-flex items-center gap-1">{lang === 'zh' ? '点击查看详细记录' : 'Click to view details'}<AppIcon name="arrowRight" size={13} /></span>
                        </span>
                      </div>
                    </>
                  )
                })()
              ) : (
                <div className="text-center py-4 text-[var(--text-secondary)]">
                  <AppIcon name="message" tone="muted" size={36} className="mx-auto mb-2" />
                  <div className="text-sm">{lang === 'zh' ? '还没有记录' : 'No records yet'}</div>
                </div>
              )}
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowLearningCharts(current => !current)}
              className="flex items-center gap-2 text-sm font-medium text-[var(--accent)] hover:underline"
            >
              <AppIcon name={showLearningCharts ? 'chevronDown' : 'chevronRight'} size={16} />
              <AppIcon name="chart" tone="violet" size={17} />
              {lang === 'zh' ? '查看学习分析' : 'View learning analytics'}
            </button>
            {showLearningCharts && (
              <div className="mt-4 animate-fade-in">
                <BookLearningAnalytics book={book} lang={lang} />
              </div>
            )}
          </div>

          {(practiceRecords.length > 0 || (book.qaPracticeRecords?.length || 0) > 0) && (
            <p className="text-center text-xs text-[var(--text-secondary)]">
              {lang === 'zh'
                ? '综合成绩只合并同一学习会话中的教学模拟和由该次教学生成的角色问答。'
                : 'The final score combines teaching and persona Q&A only when they belong to the same learning session.'}
            </p>
          )}

          {/* 完成提示 */}
          {!practiceComplete && (
            <div className="rounded-xl border-2 border-[var(--accent)]/30 bg-gradient-to-r from-[var(--accent)]/8 to-[var(--success)]/8 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/12">
                    <AppIcon name="clipboard" tone="cyan" size={20} />
                  </div>
                  <div>
                    <h3 className="mb-0.5 text-base font-semibold text-[var(--accent)]">
                      {lang === 'zh' ? '阅读完成条件' : 'Completion Requirements'}
                    </h3>
                    <p className="text-sm text-[var(--text-secondary)]">
                      {lang === 'zh' 
                        ? '同一学习会话：教学模拟 60分+ ｜ 角色问答全部 60分+'
                        : 'Same session: Teaching 60+ | All Q&A 60+'}
                    </p>
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--status-warning-border,rgba(217,119,6,0.45))] bg-[var(--status-warning-bg,rgba(217,119,6,0.14))] px-3 py-1.5">
                  <span className="text-xs font-semibold text-[var(--status-warning-fg,#b45309)]">
                    {lang === 'zh' ? '待完成' : 'Pending'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* 教学模拟 */}
          <div className="card">
            <div className="flex items-center gap-3 mb-4">
              <AppIcon name="graduation" tone="blue" size={30} />
              <div>
                <h2 className="text-xl font-bold">{t(lang, 'practice.title')}</h2>
                <p className="text-[var(--text-secondary)]">{t(lang, 'practice.subtitle')}</p>
              </div>
            </div>

            <div className="mb-4">
              <ScoringCriteriaDisplay mode="teaching" lang={lang} compact />
            </div>

            <p className="mb-4 text-xs leading-5 text-[var(--text-secondary)]">{lang === 'zh'
              ? 'AI 评估需自行配置 TokenDance API Key，调用费用由你的 TokenDance 账户承担，实际费用以平台账单为准。'
              : 'Configure your own TokenDance API key for AI evaluation. Charges apply to your TokenDance account according to its billing.'}</p>

              <>
                <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="inline-flex items-center gap-2 text-sm font-medium">
                        <AppIcon name={readingEvidence.length === 0 ? 'sparkles' : 'check'} tone={readingEvidence.length === 0 ? 'blue' : 'green'} size={16} />
                        {readingEvidence.length === 0
                          ? (lang === 'zh'
                              ? `${readingPercentage !== null ? `已记录站内阅读进度 ${readingPercentage}%；` : ''}可以直接开始，AI 将根据本次复述提供学习方案`
                              : `${readingPercentage !== null ? `${readingPercentage}% in-app reading progress is recorded; ` : ''}you can start now and AI will adapt the learning plan to this retelling`)
                          : (lang === 'zh'
                              ? `AI 将结合 ${readingEvidence.length} 条划线 / 笔记${readingPercentage !== null ? `和 ${readingPercentage}% 阅读进度` : ''}分析复述`
                              : `AI will use ${readingEvidence.length} highlights/notes${readingPercentage !== null ? ` and ${readingPercentage}% reading progress` : ''} to analyze the retelling`)}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {readingEvidence.length === 0 && (
                          <button
                            type="button"
                            onClick={() => setShowHighlightImport(true)}
                            className="btn-secondary min-h-10 gap-1.5 !px-3 !text-xs"
                          >
                            <AppIcon name="download" size={15} />
                            {lang === 'zh' ? '导入已有笔记' : 'Import existing notes'}
                          </button>
                        )}
                        {book.documentContent && (
                          <button
                            type="button"
                            onClick={() => {
                              setReaderFocusChapter(null)
                              handleTabChange('reader')
                            }}
                            className="btn-secondary min-h-10 gap-1.5 !px-3 !text-xs"
                          >
                            <AppIcon name="bookOpen" size={15} />
                            {lang === 'zh' ? '阅读原文（可选）' : 'Read source (optional)'}
                          </button>
                        )}
                      </div>
                    </div>
                    {readingEvidence.length > 0 && (
                      <ul className="mt-2 space-y-1 text-xs text-[var(--text-secondary)]">
                        {readingEvidence.slice(0, 3).map(item => (
                          <li key={item.ref} className="truncate">
                            <span className="mr-1 font-semibold text-[var(--accent)]">[{item.ref}]</span>
                            {item.quote || item.note}
                          </li>
                        ))}
                        {readingEvidence.length > 3 && (
                          <li>{lang === 'zh' ? `其余 ${readingEvidence.length - 3} 条已一并发送给 AI。` : `${readingEvidence.length - 3} more sent to AI.`}</li>
                        )}
                      </ul>
                    )}
                  </div>
                <h3 className="font-semibold mb-1">{t(lang, 'practice.teach')}</h3>
                <p className="text-sm text-[var(--text-secondary)] mb-3">{t(lang, 'practice.teachDesc')}</p>

                <textarea
                  value={teachingNote}
                  readOnly={practiceBusy}
                  onChange={e => {
                    setTeachingNote(e.target.value)
                    setPracticeError(null)
                    if (practiceStatus === 'saved') setPracticeStatus('idle')
                  }}
                  maxLength={MAX_AI_ANSWER_LENGTH}
                  placeholder={t(lang, 'practice.teachPlaceholder')}
                  className="input-field min-h-[250px] resize-y mb-2"
                />

                {practiceStatus !== 'idle' && (
                  <p role="status" className="mb-3 text-sm text-[var(--text-secondary)]">
                    {practiceStatus === 'evaluating'
                      ? (lang === 'zh' ? '正在评估教学内容，请稍候…' : 'Evaluating your teaching content…')
                      : practiceStatus === 'saving'
                        ? (lang === 'zh' ? '评估已完成，正在保存实践记录…' : 'Evaluation complete. Saving the practice record…')
                        : (lang === 'zh' ? '评估完成，已保存到实践记录。' : 'Evaluation complete and saved to practice history.')}
                  </p>
                )}

                {practiceError && (
                  <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-danger-border,rgba(220,38,38,0.35))] bg-[var(--status-danger-bg,rgba(220,38,38,0.1))] px-3 py-2 text-sm text-[var(--status-danger-fg,#b91c1c)]">
                    <span>{practiceError}</span>
                    {(missingApiKey || aiConsentRequired || apiKeyInvalid || practiceError.includes('TokenDance')) && (
                      <button type="button" onClick={onOpenSettings} className="btn-secondary py-1.5 text-xs">
                        {lang === 'zh' ? '前往设置' : 'Open Settings'}
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className={`text-sm font-medium ${teachingNote.length >= 200 ? 'text-[var(--status-success-fg,#15803d)]' : 'text-[var(--text-secondary)]'}`}>
                    {teachingNote.length.toLocaleString()} / {MAX_AI_ANSWER_LENGTH.toLocaleString()} {lang === 'zh' ? '字' : 'chars'}
                    {teachingNote.length < 200 && <span className="ml-2 text-[var(--status-warning-fg,#b45309)]">({t(lang, 'practice.minChars')})</span>}
                  </span>
                  <button
                    onClick={handleSubmitPractice}
                    disabled={practiceBusy || teachingNote.length < 200}
                    className="btn-primary"
                  >
                    {practiceBusy ? (lang === 'zh' ? '处理中…' : 'Processing…') : t(lang, 'practice.getReview')}
                  </button>
                </div>
                {pendingPracticeEvaluation && (
                  <section aria-label={lang === 'zh' ? '本次评估结果' : 'Current evaluation'} className="mt-4 border-t border-[var(--border)] pt-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">{lang === 'zh' ? '本次评估结果' : 'Current evaluation'}</h3>
                      <CopyContentButton content={pendingPracticeEvaluation.review} lang={lang} />
                    </div>
                    <p className="mb-3 font-semibold">{t(lang, 'practice.overall')}: {pendingPracticeEvaluation.scores.overall}</p>
                    <MarkdownRenderer content={pendingPracticeEvaluation.review} />
                  </section>
                )}
              </>
          </div>

          {/* 实践记录 - 移到教学模拟下方，默认折叠 */}
          {practiceRecords.length > 0 && (
            <div className="card" ref={practiceHistoryRef}>
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => setShowPracticeHistory(!showPracticeHistory)}
                  className="min-w-0 flex-1 flex items-center gap-2 rounded-lg p-2 text-left transition-colors hover:bg-[var(--bg-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]/50"
                >
                  <h3 className="min-w-0 flex items-center gap-2 font-semibold"><AppIcon name="chart" tone="blue" size={18} />{t(lang, 'practice.history')} ({practiceRecords.length})</h3>
                </button>
                {showPracticeHistory && (
                  <CopyContentButton content={practiceHistoryText} lang={lang} label={lang === 'zh' ? '复制实践记录' : 'Copy practice records'} />
                )}
                <button
                  type="button"
                  onClick={() => setShowPracticeHistory(!showPracticeHistory)}
                  className="inline-flex min-h-10 min-w-10 items-center justify-center mr-1 rounded-lg transition-colors hover:bg-[var(--bg-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50"
                  aria-label={lang === 'zh' ? (showPracticeHistory ? '收起实践记录' : '展开实践记录') : (showPracticeHistory ? 'Collapse practice records' : 'Expand practice records')}
                >
                  <AppIcon name="chevronDown" tone="muted" size={18} className={`transition-transform duration-200 ${showPracticeHistory ? 'rotate-180' : ''}`} />
                </button>
              </div>
              
              {showPracticeHistory && (
                <div className="mt-4 space-y-4 animate-fade-in">
                  {practiceRecords.slice().reverse().map(record => (
                    <div
                      key={record.id}
                      className="bg-[var(--bg-secondary)] rounded-xl p-4"
                      data-reading-source-kind="practice"
                      data-reading-source-id={record.id}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-3">
                          <span className={`text-2xl font-bold ${record.passed ? 'text-[var(--status-success-fg,#15803d)]' : 'text-[var(--status-warning-fg,#b45309)]'}`}>
                            {record.scores.overall}
                          </span>
                          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            record.passed
                              ? 'border-[var(--status-success-border,rgba(22,163,74,0.3))] bg-[var(--status-success-bg,rgba(22,163,74,0.12))] text-[var(--status-success-fg,#15803d)]'
                              : 'border-[var(--status-warning-border,rgba(217,119,6,0.3))] bg-[var(--status-warning-bg,rgba(217,119,6,0.12))] text-[var(--status-warning-fg,#b45309)]'
                          }`}>
                            {record.passed ? t(lang, 'practice.passed') : t(lang, 'practice.notPassed')}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-[var(--text-secondary)]">
                            {new Date(record.createdAt).toLocaleString()}
                          </span>
                          <span className="text-xs text-[var(--text-secondary)]">
                            {lang === 'zh' ? '会话' : 'Session'} {record.sessionId?.slice(-6)}
                          </span>
                          <button onClick={() => void handleDeleteRecord(record.id)} className="text-[var(--status-danger-fg,#b91c1c)] text-sm font-medium hover:underline">
                            {t(lang, 'practice.deleteRecord')}
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 mb-3">
                        {(['accuracy', 'completeness', 'clarity'] as const).map(key => (
                          <div key={key} className="bg-[var(--bg-card)] rounded-lg p-2 text-center">
                            <div className="text-xs text-[var(--text-secondary)]">{t(lang, `practice.${key}`)}</div>
                            <div className={`font-semibold ${record.scores[key] >= 60 ? 'text-[var(--status-success-fg,#15803d)]' : 'text-[var(--status-warning-fg,#b45309)]'}`}>
                              {record.scores[key]}
                            </div>
                          </div>
                        ))}
                      </div>
                      <details open={practiceStatus === 'saved' && record.id === practiceRecords[practiceRecords.length - 1]?.id
                        ? true
                        : sourceTarget?.kind === 'practice' && sourceTarget.bookId === book.id && sourceTarget.recordId === record.id
                          ? true
                          : undefined}>
                        <summary className="cursor-pointer text-sm text-[var(--accent)]">
                          {lang === 'zh' ? '查看详情' : 'View details'}
                        </summary>
                        <div className="mt-3 space-y-4 text-sm">
                          <div>
                            <p className="text-xs text-[var(--text-secondary)] mb-2">
                              {lang === 'zh' ? 'AI 点评：' : 'AI Review:'}
                            </p>
                            <div className="bg-[var(--bg-card)] rounded p-3">
                              <MarkdownRenderer content={record.aiReview} onQuoteSelected={handleQuoteSelected} selectionSource={practiceSelectionSource(record.id)} lang={lang} />
                              <SourceEvidence
                                content={record.aiReview}
                                documentContent={book.documentContent}
                                highlights={readingEvidence}
                                lang={lang}
                              />
                            </div>
                          </div>
                          <div>
                            <p className="text-xs text-[var(--text-secondary)] mb-2">
                              {lang === 'zh' ? '教学输出：' : 'Teaching Output:'}
                            </p>
                            <div className="bg-[var(--bg-card)] rounded p-3">
                              <MarkdownRenderer content={record.content} onQuoteSelected={handleQuoteSelected} selectionSource={practiceSelectionSource(record.id)} lang={lang} />
                            </div>
                          </div>
                        </div>
                      </details>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 角色问答 */}
          <QAPractice
            book={book}
            apiKey={apiKey}
            needsAiConfiguration={needsAiConfiguration}
            lang={lang}
            quotes={quotes}
            onBookUpdate={handleBookUpdate}
            showHistory={qaShowHistory}
            onShowHistoryChange={setQaShowHistory}
            historyRef={qaHistoryRef}
            sourceTarget={sourceTarget}
            onOpenSettings={onOpenSettings}
            onQuoteSelected={handleQuoteSelected}
          />

          {/* 相关推荐 - 移到独立 Tab */}
        </div>
      )}

      {/* Notes Tab */}
      {activeTab === 'notes' && (
        <div className={styles.modeContent}>
          <div className="card mb-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-xl font-bold"><AppIcon name="note" tone="amber" size={22} />{t(lang, 'practice.notes')}</h2>
              <button
                type="button"
                onClick={() => setShowHighlightImport(true)}
                disabled={noteSaving}
                className="btn-secondary !px-3 !py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                data-tip={lang === 'zh' ? '导入微信读书、Kindle、Readwise 等平台的划线与笔记' : 'Import highlights and notes from WeChat Reading, Kindle, Readwise, and more'}
              >
                <AppIcon name="download" tone="amber" size={16} />
                {lang === 'zh' ? '导入笔记' : 'Import notes'}
              </button>
            </div>
            <textarea
              value={newNote}
              onChange={e => {
                setNewNote(e.target.value)
                setNoteError(null)
              }}
              maxLength={MAX_NOTE_LENGTH}
              placeholder={t(lang, 'practice.notesPlaceholder')}
              className="input-field min-h-[120px] resize-y mb-2"
            />
            <div className="mb-4 flex items-center justify-between gap-4 text-xs text-[var(--text-secondary)]">
              <span className={noteError ? 'text-[var(--status-danger-fg,#b91c1c)] font-medium' : ''}>{noteError || ''}</span>
              <span className="shrink-0">{newNote.length.toLocaleString()} / {MAX_NOTE_LENGTH.toLocaleString()}</span>
            </div>
            <button onClick={handleSaveNote} disabled={!newNote.trim() || noteSaving} className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed">
              {noteSaving
                ? (lang === 'zh' ? '保存中...' : 'Saving...')
                : (lang === 'zh' ? '添加笔记' : 'Add Note')}
            </button>
          </div>

          <div className="card">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-semibold"><AppIcon name="library" tone="blue" size={19} />{lang === 'zh' ? '笔记历史' : 'History'} ({noteRecords.length})</h3>
              <div className="flex flex-wrap items-center gap-1">
                {([
                  { key: 'all' as const, label: lang === 'zh' ? '全部' : 'All' },
                  { key: 'reading' as const, label: lang === 'zh' ? '原文划线' : 'Highlights' },
                  { key: 'import' as const, label: lang === 'zh' ? '外部导入' : 'Imported' },
                  { key: 'manual' as const, label: lang === 'zh' ? '手工笔记' : 'Notes' }
                ]).map(option => (
                  <button
                    key={option.key}
                    type="button"
                    onClick={() => setNoteSourceFilter(option.key)}
                    aria-pressed={noteSourceFilter === option.key}
                    className={`rounded-full px-2.5 py-1 text-xs transition ${
                      noteSourceFilter === option.key
                        ? 'bg-[var(--accent)] text-[var(--mac-on-accent,#fff)] font-medium'
                        : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            {noteTagOptions.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-1">
                <span className="mr-1 text-xs text-[var(--text-secondary)]">{lang === 'zh' ? '标签' : 'Tags'}</span>
                {([
                  { key: null as string | null, label: lang === 'zh' ? '全部标签' : 'All tags' },
                  ...noteTagOptions.map(tag => ({ key: tag as string | null, label: tag }))
                ]).map(option => (
                  <button
                    key={option.key ?? '__all__'}
                    type="button"
                    onClick={() => setNoteTagFilter(option.key)}
                    aria-pressed={noteTagFilter === option.key}
                    className={`rounded-full px-2.5 py-1 text-xs transition ${
                      noteTagFilter === option.key
                        ? 'bg-[var(--accent)] text-[var(--mac-on-accent,#fff)] font-medium'
                        : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
            {noteRecords.length === 0 ? (
              <p className="text-[var(--text-secondary)] text-center py-8">
                {lang === 'zh' ? '还没有笔记' : 'No notes yet'}
              </p>
            ) : visibleNoteRecords.length === 0 ? (
              <p className="text-[var(--text-secondary)] text-center py-8">
                {lang === 'zh' ? '当前筛选条件下没有笔记' : 'No notes match this filter'}
              </p>
            ) : (
              <div className="space-y-3">
                {visibleNoteRecords.slice().reverse().map(note => {
                  const isEditing = editingNoteId === note.id
                  const noteColor = note.color || DEFAULT_HIGHLIGHT_COLOR
                  const hasDistinctNoteBody = Boolean(note.content.trim()) && (!note.quote || note.content.trim() !== note.quote.trim())
                  return (
                  <SelectableContent
                    key={note.id}
                    className="bg-[var(--bg-secondary)] rounded-xl p-4"
                    lang={lang}
                    source={noteSelectionSource(note)}
                    onSaveSelection={handleQuoteSelected}
                    saveLabel={lang === 'zh' ? '加入金句' : 'Save quote'}
                  >
                    <div data-reading-source-kind="note" data-reading-source-id={note.id}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        {(note.quote || note.color) && (
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${HIGHLIGHT_DOT_CLASSES[noteColor]}`}
                            aria-label={colorLabel(noteColor, lang === 'zh')}
                          />
                        )}
                        <span className={`shrink-0 rounded px-2 py-1 text-xs ${
                          note.source === 'reading'
                            ? 'bg-[var(--accent)]/20 text-[var(--accent)]'
                            : note.source === 'import'
                              ? 'bg-[var(--status-success-bg,rgba(22,163,74,0.12))] text-[var(--status-success-fg,#15803d)]'
                              : 'bg-[var(--bg-card)] text-[var(--text-secondary)]'
                        }`}>
                          {note.source === 'reading'
                            ? (lang === 'zh' ? '原文划线' : 'Highlight')
                            : note.source === 'import'
                              ? (lang === 'zh' ? '外部导入' : 'Imported')
                              : (lang === 'zh' ? '手工笔记' : 'Note')}
                        </span>
                        {note.phaseId && (
                          <span className="text-xs bg-[var(--accent)]/20 text-[var(--accent)] px-2 py-1 rounded">
                            {t(lang, `phases.${note.phaseId}.subtitle`)}
                          </span>
                        )}
                        {note.chapterTitle && (
                          <span className="min-w-0 truncate text-xs text-[var(--text-secondary)]">
                            {note.chapterTitle}
                          </span>
                        )}
                        <span className="text-xs text-[var(--text-secondary)]">
                          {new Date(note.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-3">
                        <button type="button" onClick={() => setQuickPractice({ noteId: note.id })} className="min-h-11 text-sm font-medium text-[var(--accent)]">
                          {lang === 'zh' ? '讲清这条笔记' : 'Explain this note'}
                        </button>
                        {book.documentContent && (
                          (typeof note.chapterIndex === 'number' && note.chapterIndex >= 0)
                          || (typeof note.offset === 'number' && Number.isFinite(note.offset))
                        ) && (
                          <button
                            type="button"
                            onClick={() => handleOpenReaderAtChapter(note.chapterIndex, note.offset)}
                            className="text-sm text-[var(--accent)]"
                          >
                            {lang === 'zh' ? '回到原文' : 'Source'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => isEditing ? cancelEditNote() : beginEditNote(note)}
                          disabled={noteSaving}
                          className="text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                        >
                          {isEditing ? (lang === 'zh' ? '取消' : 'Cancel') : (lang === 'zh' ? '编辑' : 'Edit')}
                        </button>
                        <button type="button" onClick={() => void handleDeleteNote(note.id)} disabled={noteSaving} className="text-[var(--status-danger-fg,#b91c1c)] text-sm disabled:opacity-50">
                          {lang === 'zh' ? '删除' : 'Delete'}
                        </button>
                      </div>
                    </div>
                    {note.quote && (
                      <blockquote className="mb-2 whitespace-pre-wrap border-l-2 border-[var(--accent)]/50 pl-3 text-sm text-[var(--text-secondary)]">
                        {note.quote}
                      </blockquote>
                    )}
                    {isEditing ? (
                      <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3">
                        <textarea
                          value={editingNoteContent}
                          onChange={event => setEditingNoteContent(event.target.value)}
                          maxLength={MAX_NOTE_LENGTH}
                          aria-label={lang === 'zh' ? '编辑笔记内容' : 'Edit note content'}
                          placeholder={note.quote
                            ? (lang === 'zh' ? '补充或修改你的想法（可留空）' : 'Add or update your note (optional)')
                            : (lang === 'zh' ? '编辑笔记内容' : 'Edit note content')}
                          className="input-field mb-2 min-h-[88px] resize-y text-sm"
                          autoFocus
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {(note.quote || note.color) ? (
                            <HighlightColorPicker
                              value={editingNoteColor}
                              onChange={setEditingNoteColor}
                              zh={lang === 'zh'}
                              disabled={noteSaving}
                            />
                          ) : <span />}
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={cancelEditNote} disabled={noteSaving} className="btn-secondary !px-3 !py-1.5 !text-xs">
                              {lang === 'zh' ? '取消' : 'Cancel'}
                            </button>
                            <button type="button" onClick={() => void handleSaveEditNote(note)} disabled={noteSaving} className="btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-50">
                              {lang === 'zh' ? '保存' : 'Save'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      hasDistinctNoteBody && <p className="whitespace-pre-wrap text-sm">{note.content}</p>
                    )}
                    {normalizeNoteTags(note.tags).length > 0 && (
                      <ul className="mt-2 flex flex-wrap items-center gap-1.5">
                        {normalizeNoteTags(note.tags).map(tag => (
                          <li key={tag} className="rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            {tag}
                          </li>
                        ))}
                      </ul>
                    )}
                    </div>
                  </SelectableContent>
                  )
                })}
              </div>
            )}
          </div>

          <div className="card mt-6">
            <h3 className="mb-4 flex items-center gap-2 font-semibold">
              <AppIcon name="bookMarked" tone="violet" size={19} />
              {lang === 'zh' ? '书签' : 'Bookmarks'} ({bookBookmarks.length})
            </h3>
            {bookBookmarks.length === 0 ? (
              <p className="py-8 text-center text-[var(--text-secondary)]">
                {lang === 'zh' ? '还没有书签。在阅读原文时点工具栏的「书签」即可添加。' : 'No bookmarks yet. Use “Bookmark” in the reader toolbar to add one.'}
              </p>
            ) : (
              <div className="space-y-3">
                {bookBookmarks.slice().reverse().map(bookmark => (
                  <SelectableContent
                    key={bookmark.id}
                    className="rounded-xl bg-[var(--bg-secondary)] p-4"
                    lang={lang}
                    source={bookmarkSelectionSource(bookmark)}
                    onSaveSelection={handleQuoteSelected}
                    saveLabel={lang === 'zh' ? '加入金句' : 'Save quote'}
                  >
                    <div data-reading-source-kind="bookmark" data-reading-source-id={bookmark.id}>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${HIGHLIGHT_DOT_CLASSES[bookmark.color || DEFAULT_HIGHLIGHT_COLOR]}`}
                          aria-hidden
                        />
                        {bookmark.chapterTitle && (
                          <span className="min-w-0 truncate text-xs text-[var(--text-secondary)]">{bookmark.chapterTitle}</span>
                        )}
                        <span className="text-xs text-[var(--text-secondary)]">
                          {new Date(bookmark.createdAt).toLocaleString()}
                        </span>
                        <span className="text-xs text-[var(--text-secondary)]">
                          {lang === 'zh'
                            ? `${colorLabel(bookmark.color || DEFAULT_HIGHLIGHT_COLOR, true)}书签`
                            : `${colorLabel(bookmark.color || DEFAULT_HIGHLIGHT_COLOR, false)} bookmark`}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        {book.documentContent && (
                          <button
                            type="button"
                            onClick={() => handleOpenReaderAtChapter(bookmark.chapterIndex, bookmark.offset)}
                            className="text-sm text-[var(--accent)]"
                          >
                            {lang === 'zh' ? '回到原文' : 'Source'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleBookmarkDeleteFromNotes(bookmark.id)}
                          disabled={bookmarkSaving}
                          className="text-sm text-[var(--status-danger-fg,#b91c1c)] disabled:opacity-50"
                        >
                          {lang === 'zh' ? '删除' : 'Delete'}
                        </button>
                      </div>
                    </div>
                    {bookmark.snippet && (
                      <blockquote className="mb-2 whitespace-pre-wrap border-l-2 border-[var(--accent)]/50 pl-3 text-sm text-[var(--text-secondary)]">
                        {bookmark.snippet}
                      </blockquote>
                    )}
                    {bookmark.label && <p className="whitespace-pre-wrap text-sm">{bookmark.label}</p>}
                    </div>
                  </SelectableContent>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recommendations Tab */}
      {activeTab === 'recommendations' && (
        <div className={styles.modeContent} data-reading-source-kind="recommendation" data-reading-source-id={book.id}>
          {book.status !== 'finished' ? (
            <div className="card text-center py-16">
              <AppIcon name="lock" tone="muted" size={56} className="mx-auto mb-4" />
              <h3 className="text-xl font-bold mb-2">
                {lang === 'zh' ? '相关推荐已锁定' : 'Recommendations Locked'}
              </h3>
              <p className="text-[var(--text-secondary)] mb-4">
                {lang === 'zh' 
                  ? '完成阅读后，系统将为你推荐相关书籍，帮助你继续深入探索' 
                  : 'Complete reading to unlock book recommendations'}
              </p>
              <div className="inline-block px-4 py-2 bg-[var(--status-warning-bg,rgba(217,119,6,0.1))] border border-[var(--status-warning-border,rgba(217,119,6,0.3))] rounded-lg">
                <p className="flex items-center gap-2 text-[var(--status-warning-fg,#b45309)] text-sm">
                  <AppIcon name="alert" size={17} />{lang === 'zh'
                    ? '需要完成六阶段学习，并通过教学模拟（60分+）和角色问答（全部60分+）才能解锁'
                    : 'Complete all six phases, pass teaching practice (60+), and pass all Q&A (60+) to unlock'}
                </p>
              </div>
            </div>
          ) : (
            <BookRecommendations 
              book={book} 
              apiKey={apiKey} 
              lang={lang}
              quotes={quotes}
              recommendations={recommendations}
              onRecommendationsChange={async (newRecs) => {
                updateBook(book.id, { recommendations: newRecs })
                try {
                  await flushPendingStoreWrites()
                } catch (error) {
                  const persistedBook = await reloadBookFromPersistence(book.id).catch(() => undefined)
                  if (persistedBook) {
                    setBook(persistedBook)
                    setRecommendations(persistedBook.recommendations || '')
                  }
                  throw error
                }
                const persistedBook = getBook(book.id)
                if (persistedBook) setBook(persistedBook)
                setRecommendations(newRecs)
              }}
              loadingRecommendations={loadingRecommendations}
              onLoadingChange={setLoadingRecommendations}
              onOpenSettings={onOpenSettings}
              needsAiConfiguration={needsAiConfiguration}
              onQuoteSelected={handleQuoteSelected}
            />
          )}
        </div>
      )}

      {showHighlightImport && (
        <HighlightImportDialog
          lang={lang}
          targetBookId={book.id}
          onImported={() => {
            const updatedBook = getBook(book.id)
            if (updatedBook) {
              setBook(updatedBook)
              setNoteRecords(updatedBook.noteRecords || [])
            }
            handleTabChange('notes')
          }}
          onClose={() => setShowHighlightImport(false)}
        />
      )}

      {quickPractice && (
        <QuickPractice
          book={book}
          lang={lang}
          initialNoteId={quickPractice.noteId}
          selection={quickPractice.selection}
          onClose={() => setQuickPractice(null)}
        />
      )}

      {showBookOrganizer && (
        <div
          className="modal-overlay"
          onClick={() => setShowBookOrganizer(false)}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.stopPropagation()
              setShowBookOrganizer(false)
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lang === 'zh' ? '书籍整理' : 'Organize book'}
            tabIndex={-1}
            className="modal-content product-dialog product-dialog-wide max-h-[calc(100dvh-32px)]"
            onClick={event => event.stopPropagation()}
          >
            <div className="product-dialog-header product-dialog-header-compact">
              <div className="product-dialog-title">
                <span className="product-dialog-title-icon"><AppIcon name="library" size={18} /></span>
                <div>
                  <h2>{lang === 'zh' ? '书籍整理' : 'Organize book'}</h2>
                  <p>{lang === 'zh' ? '管理书单归属与书籍关系' : 'Manage list membership and book relationships'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBookOrganizer(false)}
                className="icon-button"
                aria-label={lang === 'zh' ? '关闭书籍整理' : 'Close book organizer'}
                data-tip={lang === 'zh' ? '关闭' : 'Close'}
              >
                <AppIcon name="close" size={20} />
              </button>
            </div>
            <div className="product-dialog-body">
            <BookListManager lang={lang} book={book} />
            </div>
          </div>
        </div>
      )}

      </div>
    </SelectableContent>
  )
}
