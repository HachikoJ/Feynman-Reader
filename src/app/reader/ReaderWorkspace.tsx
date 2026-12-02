'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import Image from 'next/image'
import dynamic from 'next/dynamic'
import { AlertTriangle, ArrowLeft, CircleHelp, ExternalLink, PanelLeft, RefreshCw, Sparkles, Sun, UserRound, X } from 'lucide-react'
import { logger } from '@/lib/logger'
import {
  AppSettings,
  Book,
  getBooks,
  getSettings,
  initializeStore,
  reloadBookFromPersistence,
  subscribeToBooks,
  subscribeToPersistenceErrors,
  PersistenceErrorInfo
} from '@/lib/store'
import { t } from '@/lib/i18n'
import Bookshelf from '@/components/Bookshelf'
import BackToTop from '@/components/BackToTop'
import AuthGuard, { useAccountAccess } from '@/components/AuthGuard'
import Onboarding, { ONBOARDING_COMPLETED_KEY, ONBOARDING_VERSION } from '@/components/Onboarding'
import TokenDanceWelcome, {
  TOKENDANCE_WELCOME_KEY,
  TOKENDANCE_WELCOME_VERSION
} from '@/components/TokenDanceWelcome'
import TokenDanceMigrationNotice, {
  TOKENDANCE_MIGRATION_NOTICE_KEY,
  TOKENDANCE_MIGRATION_NOTICE_VERSION
} from '@/components/TokenDanceMigrationNotice'
import TokenDanceLogo from '@/components/TokenDanceLogo'
import WatchaLogo from '@/components/WatchaLogo'
import WatchaProductBadge from '@/components/WatchaProductBadge'
import AccountAvatar from '@/components/AccountAvatar'
import AppIcon from '@/components/AppIcon'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import UndoRedoControls, { useUndoRedoShortcuts } from '@/components/UndoRedoControls'
import {
  getActiveStartupPrompt,
  isAIConfigurationComplete,
  shouldShowOnboarding,
  shouldShowTokenDanceWelcome,
  shouldShowTokenDanceMigration,
  hasUserHistory
} from '@/lib/startupPrompt'
import { useServiceWorker } from '@/lib/useServiceWorker'
import AITaskStatus from '@/components/AITaskStatus'
import { LoadingState, Skeleton } from '@/components/Skeleton'
import { APP_ROUTES, READING_STEP_HISTORY_KEY } from '@/lib/appRoutes'
import { accountLoginHref, isLocalAuthBypassEnabled, isWatchaOAuthEnabled } from '@/lib/accountClient'
import { isTokenDanceEnabled } from '@/lib/aiProviderPolicy'
import { SAMPLE_BOOK_ID } from '@/lib/sampleBook'
import { ASSISTANT_TOGGLE_EVENT } from '@/lib/assistantEvents'
import { trapFocus } from '@/lib/accessibility'
import { MacAppearanceControls, useMacAppearance } from './MacAppearance'
import {
  assistantSourceHref,
  assistantSourceTargetFromSearchParams,
  type AssistantSource,
  type AssistantSourceTarget
} from '@/lib/assistantSources'

type View = 'bookshelf' | 'reading' | 'settings'
type InitialReadingTab = 'reader' | 'notes' | 'practice'
type WorkspaceRoute = {
  view: View
  bookId?: string
  sourceTarget?: AssistantSourceTarget | null
}

const WORKSPACE_HISTORY_KEY = '__feynmanReaderWorkspace'
type WorkspaceHistoryState = {
  [WORKSPACE_HISTORY_KEY]?: true
  view: View
  bookId?: string
  sourceTarget?: AssistantSourceTarget | null
}

function workspaceHref(view: View, bookId?: string, sourceTarget?: AssistantSourceTarget | null): string {
  if (view === 'reading' && bookId) {
    return sourceTarget
      ? assistantSourceHref({ ...sourceTarget, bookId })
      : `/?view=reading&bookId=${encodeURIComponent(bookId)}`
  }
  if (view === 'settings') return '/?view=settings'
  return '/'
}

function workspaceRouteFromLocation(location: Location): WorkspaceRoute {
  const params = new URLSearchParams(location.search)
  const requestedView = params.get('view')
  if (requestedView === 'reading' && params.get('bookId')) {
    return {
      view: 'reading',
      bookId: params.get('bookId') || undefined,
      sourceTarget: assistantSourceTargetFromSearchParams(params)
    }
  }
  if (requestedView === 'settings') return { view: 'settings' }
  return { view: 'bookshelf' }
}

async function loadBookForReading(id: string): Promise<Book> {
  const cachedBook = getBooks().find(book => book.id === id)
  if (cachedBook && (cachedBook.isSample || id === SAMPLE_BOOK_ID) && !cachedBook._summaryOnly) return cachedBook
  const loadedBook = await reloadBookFromPersistence(id)
  if (!loadedBook) throw new Error('未能读取这本书的完整学习数据，请重新读取。')
  if (loadedBook._summaryOnly) throw new Error('书籍详情尚未完整加载，请重新读取。')
  return loadedBook
}

const loadReadingView = () => import('@/components/ReadingView')
const ReadingView = dynamic(loadReadingView, {
  loading: () => <div className="py-8"><LoadingState type="reading" count={4} lang="zh" /></div>
})
const Settings = dynamic(() => import('@/components/Settings'), {
  loading: () => <div className="py-8"><LoadingState type="settings" count={4} lang="zh" /></div>
})
const AssistantWorkspace = dynamic(() => import('@/components/AssistantWorkspace'), {
  loading: () => null
})

const TOKENDANCE_PRICING_URL = 'https://tokendance.space/models/deepseek-v4-flash-0731'
const ACCOUNT_CLOUD_NOTICE_KEY = 'feynman-account-cloud-notice-v1'

function AccountEntry({ lang, returnTo }: { lang: AppSettings['language']; returnTo: string }) {
  const { user, checking, isAuthenticated } = useAccountAccess()
  const localOnlyMode = isLocalAuthBypassEnabled()
  const signedIn = Boolean(user) || isAuthenticated
  const watchaEnabled = isWatchaOAuthEnabled()

  if (localOnlyMode && !user) {
    return (
      <span
        className="mac-account-entry text-[var(--text-secondary)]"
        aria-label={lang === 'zh' ? '备案期间本地模式' : 'Local-only mode during domain filing'}
        data-tip={lang === 'zh' ? '备案期间本地模式' : 'Local-only mode'}
      >
        <UserRound size={16} aria-hidden="true" />
        <span className="hidden sm:inline">{lang === 'zh' ? '本地模式' : 'Local mode'}</span>
      </span>
    )
  }

  return (
    <a
      href={signedIn ? '/account' : accountLoginHref(returnTo)}
      className="mac-account-entry text-[var(--accent)]"
      aria-label={signedIn ? (lang === 'zh' ? '打开账号中心' : 'Open Account Center') : (lang === 'zh' ? (watchaEnabled ? '使用【观猹】登录' : '登录账号') : (watchaEnabled ? 'Sign in with Watcha' : 'Sign in'))}
      data-tip={signedIn ? (lang === 'zh' ? '账号中心' : 'Account Center') : (lang === 'zh' ? (watchaEnabled ? '使用【观猹】登录' : '登录账号') : (watchaEnabled ? 'Sign in with Watcha' : 'Sign in'))}
      aria-disabled={checking}
    >
      <AccountAvatar avatarUrl={user?.avatarUrl} name={user?.displayName} watcha={user ? Boolean(user.tokendanceSubject) : watchaEnabled} />
      <span className="hidden sm:inline">
        {checking ? (lang === 'zh' ? '读取账号' : 'Checking') : signedIn ? (lang === 'zh' ? '账号中心' : 'Account') : (lang === 'zh' ? (watchaEnabled ? '【观猹】登录' : '登录账号') : (watchaEnabled ? 'Watcha sign-in' : 'Sign in'))}
      </span>
    </a>
  )
}

function AccountCloudNotice({ lang, hidden, returnTo }: { lang: AppSettings['language']; hidden: boolean; returnTo: string }) {
  const { checking, isAuthenticated } = useAccountAccess()
  const localOnlyMode = isLocalAuthBypassEnabled()
  const [dismissed, setDismissed] = useState(true)

  useEffect(() => {
    setDismissed(localStorage.getItem(ACCOUNT_CLOUD_NOTICE_KEY) === 'dismissed')
  }, [])

  if (hidden || localOnlyMode || checking || isAuthenticated || dismissed) return null

  const dismiss = () => {
    localStorage.setItem(ACCOUNT_CLOUD_NOTICE_KEY, 'dismissed')
    setDismissed(true)
  }

  return (
    <div role="status" className="border-b border-[var(--accent)]/20 bg-[var(--accent)]/8 px-3 py-2.5 sm:px-4">
      <div className="mx-auto flex max-w-6xl items-start gap-2.5 text-sm">
        {isWatchaOAuthEnabled() ? <WatchaLogo size={20} className="mt-0.5" /> : <UserRound size={17} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />}
        <p className="min-w-0 flex-1 leading-5 text-[var(--text-secondary)]">
          {lang === 'zh'
            ? `先浏览系统示例，体验完整学习流程；${isWatchaOAuthEnabled() ? '通过【观猹】' : ''}登录后，开始自己的阅读与练习。`
            : `Explore the system sample to try the complete learning flow, then sign in${isWatchaOAuthEnabled() ? ' with Watcha' : ''} to begin your own reading and practice.`}
        </p>
        <a href={accountLoginHref(returnTo)} className="shrink-0 font-medium text-[var(--accent)] hover:underline">
          {lang === 'zh' ? '登录' : 'Sign in'}
        </a>
        <button type="button" onClick={dismiss} className="icon-button h-8 w-8 shrink-0" aria-label={lang === 'zh' ? '关闭通知' : 'Dismiss notice'} data-tip={lang === 'zh' ? '关闭通知' : 'Dismiss'}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true">
      <path d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.58.11.79-.25.79-.56v-2.24c-3.22.7-3.9-1.37-3.9-1.37-.52-1.34-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.57-.29-5.27-1.28-5.27-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.47.11-3.05 0 0 .97-.31 3.16 1.18A10.98 10.98 0 0 1 12 6.11c.98 0 1.96.13 2.88.39 2.19-1.49 3.15-1.18 3.15-1.18.63 1.58.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.71 5.39-5.29 5.68.42.36.79 1.07.79 2.16v3.25c0 .31.21.68.8.56A11.5 11.5 0 0 0 12 .7Z" />
    </svg>
  )
}

function ReaderWorkspaceContent() {
  const { hasSignedInAccount, userId, checking: checkingAccount } = useAccountAccess()
  const localOnlyMode = isLocalAuthBypassEnabled()
  const [view, setView] = useState<View>('bookshelf')
  const [settings, setSettings] = useState<AppSettings>({
    apiKey: '',
    language: 'zh',
    theme: 'light',
    hideApiKeyAlert: false,
    quotes: [],
    quotesInitialized: false
  })
  const [selectedBook, setSelectedBook] = useState<Book | null>(null)
  const [bookLoadError, setBookLoadError] = useState<{ id: string; message: string; initialTab?: InitialReadingTab } | null>(null)
  const [loadingBookId, setLoadingBookId] = useState<string | null>(null)
  const bookLoadAttempt = useRef(0)
  const [mounted, setMounted] = useState(false)
  const [initializationError, setInitializationError] = useState<string | null>(null)
  const [initializationAttempt, setInitializationAttempt] = useState(0)
  const [storageWriteError, setStorageWriteError] = useState<PersistenceErrorInfo | null>(null)
  const [bookshelfKey, setBookshelfKey] = useState(0) // 用于强制刷新书架
  const [showOnboarding, setShowOnboarding] = useState(false) // P0 新增：新手引导
  const [showTokenDanceWelcome, setShowTokenDanceWelcome] = useState(false)
  const [showTokenDanceMigration, setShowTokenDanceMigration] = useState(false)
  const [openDataManagement, setOpenDataManagement] = useState(false)
  const [focusApiConfigurationRequest, setFocusApiConfigurationRequest] = useState(0)
  const [focusSearchRequest, setFocusSearchRequest] = useState(0)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [compact, setCompact] = useState(false)
  const [phone, setPhone] = useState(false)
  const [toolbarScrolled, setToolbarScrolled] = useState(false)
  const [shelfSidebar, setShelfSidebar] = useState<HTMLDivElement | null>(null)
  const [shelfToolbar, setShelfToolbar] = useState<HTMLDivElement | null>(null)
  const [shelfDock, setShelfDock] = useState<HTMLDivElement | null>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const sidebarToggleRef = useRef<HTMLButtonElement>(null)
  const sidebarCloseRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const appearancePopoverRef = useRef<HTMLDetailsElement>(null)
  const pendingAssistantToggleRef = useRef(false)
  const assistantListeningRef = useRef(false)
  const { appearance, update: updateAppearance } = useMacAppearance(settings.theme, mounted)
  const [assistantReady, setAssistantReady] = useState(false)
  const [assistantBooks, setAssistantBooks] = useState<Book[]>(() => getBooks())
  const [sourceTarget, setSourceTarget] = useState<AssistantSourceTarget | null>(null)
  const currentViewRef = useRef<View>('bookshelf')
  const currentBookIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!mounted) return
    const viewport = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 860px)') : null
    const phoneViewport = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 639px)') : null
    const syncViewport = () => {
      setCompact(Boolean(viewport?.matches))
      setPhone(Boolean(phoneViewport?.matches))
      if (!viewport?.matches) setMobileSidebarOpen(false)
    }
    const syncScroll = () => setToolbarScrolled(window.scrollY > 8)
    syncViewport()
    syncScroll()
    viewport?.addEventListener?.('change', syncViewport)
    phoneViewport?.addEventListener?.('change', syncViewport)
    window.addEventListener('scroll', syncScroll, { passive: true })
    return () => {
      viewport?.removeEventListener?.('change', syncViewport)
      phoneViewport?.removeEventListener?.('change', syncViewport)
      window.removeEventListener('scroll', syncScroll)
    }
  }, [mounted])

  useEffect(() => {
    const sidebar = sidebarRef.current
    const content = contentRef.current
    const dock = dockRef.current
    const sidebarToggle = sidebarToggleRef.current
    if (!sidebar || !content || !dock) return
    const drawerOpen = compact && mobileSidebarOpen
    sidebar.inert = compact ? !drawerOpen : sidebarCollapsed
    content.inert = drawerOpen
    dock.inert = drawerOpen
    if (!drawerOpen) return

    const restoreFocus = trapFocus(sidebar)
    sidebarCloseRef.current?.focus()
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMobileSidebarOpen(false)
    }
    sidebar.addEventListener('keydown', onEscape)
    return () => {
      restoreFocus()
      sidebar.removeEventListener('keydown', onEscape)
      content.inert = false
      dock.inert = false
      if (sidebarToggle?.isConnected) sidebarToggle.focus({ preventScroll: true })
    }
  }, [compact, mobileSidebarOpen, mounted, sidebarCollapsed])

  // P1 新增：启用撤销/重做快捷键
  useUndoRedoShortcuts(settings.language)
  useServiceWorker()

  useEffect(() => {
    currentViewRef.current = view
    currentBookIdRef.current = selectedBook?.id || null
  }, [selectedBook?.id, view])

  useEffect(() => {
    setAssistantBooks(getBooks())
    return subscribeToBooks(() => setAssistantBooks(getBooks()))
  }, [])

  useEffect(() => {
    if (!mounted) return
    const readingTimer = window.setTimeout(() => { void loadReadingView() }, 0)
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
      cancelIdleCallback?: (handle: number) => void
    }
    const assistantIdle = idleWindow.requestIdleCallback?.(() => setAssistantReady(true), { timeout: 1500 })
    const assistantTimer = assistantIdle === undefined
      ? window.setTimeout(() => setAssistantReady(true), 800)
      : null
    return () => {
      window.clearTimeout(readingTimer)
      if (assistantIdle !== undefined) idleWindow.cancelIdleCallback?.(assistantIdle)
      if (assistantTimer !== null) window.clearTimeout(assistantTimer)
    }
  }, [mounted])

  useEffect(() => {
    if (!localOnlyMode && checkingAccount) return
    let cancelled = false
    const initialParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
    const isTokenDanceCallback = initialParams?.get('tokendance_callback') === '1'
    const requestedView = initialParams?.get('view')
    const requestedBookId = initialParams?.get('bookId')
    const shouldOpenSettings = requestedView === 'settings'
    if (isTokenDanceCallback || shouldOpenSettings) {
      setView('settings')
    }
    let storageErrorTimer: ReturnType<typeof setTimeout> | null = null
    const unsubscribePersistenceErrors = subscribeToPersistenceErrors(error => {
      if (storageErrorTimer !== null) {
        clearTimeout(storageErrorTimer)
        storageErrorTimer = null
      }
      if (error === null) {
        if (!cancelled) setStorageWriteError(null)
        return
      }
      // A short network/auth blip is common during OAuth redirects. Wait before
      // showing the blocking warning; a successful retry clears it immediately.
      storageErrorTimer = setTimeout(() => {
        storageErrorTimer = null
        if (!cancelled) setStorageWriteError(error as PersistenceErrorInfo)
      }, 1500)
    })

    const initialize = async () => {
      try {
        await initializeStore({ authenticated: hasSignedInAccount, userId })
      } catch (error) {
        logger.error('Learning data initialization failed:', error)
        if (!cancelled) {
          // AuthGuard renders the login screen for an expired/missing session;
          // do not replace it with a misleading local-storage error.
          setInitializationError(error instanceof Error && error.message.includes('登录状态')
            ? null
            : error instanceof Error ? error.message : '读取学习数据时发生未知错误。')
          setMounted(true)
        }
        return
      }

      if (cancelled) return

      const saved = getSettings()
      setSettings(saved)
      const books = getBooks()
      const currentRoute = typeof window !== 'undefined' ? workspaceRouteFromLocation(window.location) : null
      if (
        requestedView === 'reading' &&
        requestedBookId &&
        currentRoute?.view === 'reading' &&
        currentRoute.bookId === requestedBookId
      ) {
        const initialBookAttempt = ++bookLoadAttempt.current
        try {
          const loadedBook = await loadBookForReading(requestedBookId)
          if (cancelled || initialBookAttempt !== bookLoadAttempt.current) return
          setBookLoadError(null)
          setSelectedBook(loadedBook)
          setView('reading')
        } catch (error) {
          if (cancelled || initialBookAttempt !== bookLoadAttempt.current) return
          setBookLoadError({ id: requestedBookId, message: error instanceof Error ? error.message : '读取书籍详情失败。' })
          setSelectedBook(null)
          setView('bookshelf')
        }
      }
      const userHasHistory = hasUserHistory(books)

      const completedOnboardingVersion = localStorage.getItem(ONBOARDING_COMPLETED_KEY)
      const showOnboardingCandidate = !localOnlyMode && shouldShowOnboarding(completedOnboardingVersion, ONBOARDING_VERSION, isTokenDanceCallback)

      const completedTokenDanceWelcomeVersion = localStorage.getItem(TOKENDANCE_WELCOME_KEY)
      const showTokenDanceWelcomeCandidate = !localOnlyMode && shouldShowTokenDanceWelcome(
        completedTokenDanceWelcomeVersion,
        TOKENDANCE_WELCOME_VERSION,
        isTokenDanceCallback,
        isAIConfigurationComplete(saved),
        userHasHistory
      )

      const completedMigrationNoticeVersion = localStorage.getItem(TOKENDANCE_MIGRATION_NOTICE_KEY)
      const showTokenDanceMigrationCandidate = isTokenDanceEnabled() && shouldShowTokenDanceMigration(
        completedMigrationNoticeVersion,
        TOKENDANCE_MIGRATION_NOTICE_VERSION,
        isTokenDanceCallback,
        !localOnlyMode && !checkingAccount && !hasSignedInAccount && userHasHistory
      )

      // Only one blocking startup message is shown per visit. Lower-priority
      // guidance remains available from the header and can appear next visit.
      if (showTokenDanceMigrationCandidate) setShowTokenDanceMigration(true)
      else if (showOnboardingCandidate) setShowOnboarding(true)
      else if (isTokenDanceEnabled() && showTokenDanceWelcomeCandidate) setShowTokenDanceWelcome(true)

      setMounted(true)
    }

    void initialize()
    return () => {
      cancelled = true
      if (storageErrorTimer !== null) clearTimeout(storageErrorTimer)
      unsubscribePersistenceErrors()
    }
  }, [checkingAccount, hasSignedInAccount, userId, initializationAttempt, localOnlyMode])

  useEffect(() => {
    if (!mounted) return
    const handlePointerDownOutside = (event: PointerEvent) => {
      const popover = appearancePopoverRef.current
      if (popover?.open && event.target instanceof Node && !popover.contains(event.target)) {
        popover.open = false
      }
    }
    const handleWorkspaceShortcuts = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey)) return
      if (document.querySelector('[aria-modal="true"], .modal-overlay')) return
      const key = event.key.toLowerCase()
      if (key === '.') {
        event.preventDefault()
        if (compact) setMobileSidebarOpen(open => !open)
        else setSidebarCollapsed(closed => !closed)
        return
      }
      if (key === 'k') {
        event.preventDefault()
        if (currentViewRef.current !== 'bookshelf') {
          pushWorkspaceRoute({ view: 'bookshelf' })
        }
        setFocusSearchRequest(n => n + 1)
      }
    }
    document.addEventListener('pointerdown', handlePointerDownOutside)
    window.addEventListener('keydown', handleWorkspaceShortcuts)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside)
      window.removeEventListener('keydown', handleWorkspaceShortcuts)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact, mounted])

  const handleAssistantListening = useCallback((listening: boolean) => {
    assistantListeningRef.current = listening
    if (listening && pendingAssistantToggleRef.current) {
      pendingAssistantToggleRef.current = false
      window.dispatchEvent(new Event(ASSISTANT_TOGGLE_EVENT))
    }
  }, [])

  const handleToggleAssistant = () => {
    if (!assistantListeningRef.current) {
      pendingAssistantToggleRef.current = true
      setAssistantReady(true)
      return
    }
    window.dispatchEvent(new Event(ASSISTANT_TOGGLE_EVENT))
  }

  const handleSettingsChange = (newSettings: AppSettings) => {
    setSettings(newSettings)
    if (appearance.followSystem && newSettings.theme !== settings.theme) updateAppearance({ followSystem: false })
  }

  const applyWorkspaceRoute = (route: WorkspaceRoute) => {
    const viewChanged = currentViewRef.current !== route.view || (route.view === 'reading' && currentBookIdRef.current !== route.bookId)
    setSourceTarget(route.sourceTarget || null)
    if (route.view === 'reading' && route.bookId) {
      if (
        currentViewRef.current === 'reading' &&
        currentBookIdRef.current === route.bookId &&
        selectedBook?.id === route.bookId
      ) {
        setView('reading')
        return
      }
      const attempt = ++bookLoadAttempt.current
      setBookLoadError(null)
      setLoadingBookId(route.bookId)
      void loadBookForReading(route.bookId)
        .then(loadedBook => {
          if (attempt !== bookLoadAttempt.current) return
          setSelectedBook(loadedBook)
          setView('reading')
          if (viewChanged) window.scrollTo({ top: 0, behavior: 'auto' })
        })
        .catch(error => {
          if (attempt !== bookLoadAttempt.current) return
          setBookLoadError({ id: route.bookId || '', message: error instanceof Error ? error.message : '读取书籍详情失败。' })
          setSelectedBook(null)
          setView('bookshelf')
        })
        .finally(() => {
          if (attempt === bookLoadAttempt.current) setLoadingBookId(null)
        })
      return
    }

    ++bookLoadAttempt.current
    setLoadingBookId(null)
    setBookLoadError(null)
    setView(route.view)
    if (viewChanged) window.scrollTo({ top: 0, behavior: 'auto' })
    if (route.view === 'bookshelf') {
      setSelectedBook(null)
      setOpenDataManagement(false)
      setBookshelfKey(previous => previous + 1)
    }
  }

  const pushWorkspaceRoute = (route: WorkspaceRoute) => {
    setMobileSidebarOpen(false)
    const nextHref = workspaceHref(route.view, route.bookId, route.sourceTarget)
    const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (currentHref !== nextHref) {
      const nextState: WorkspaceHistoryState = {
        ...window.history.state,
        [WORKSPACE_HISTORY_KEY]: true,
        ...route,
        sourceTarget: route.sourceTarget || null
      }
      window.history.pushState(nextState, '', nextHref)
    }
    applyWorkspaceRoute(route)
  }

  const handleOpenBook = async (id: string, initialTab?: InitialReadingTab) => {
    const attempt = ++bookLoadAttempt.current
    setSourceTarget(null)
    setBookLoadError(null)
    setLoadingBookId(id)
    try {
      const loadedBook = await loadBookForReading(id)
      if (attempt !== bookLoadAttempt.current) return
      const nextHref = workspaceHref('reading', id)
      const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`
      if (currentHref !== nextHref || initialTab) {
        const nextState = { ...window.history.state }
        delete nextState[READING_STEP_HISTORY_KEY]
        delete nextState.readingBookId
        delete nextState.readingTab
        delete nextState.readingPhase
        delete nextState.sourceTarget
        if (initialTab) {
          nextState[READING_STEP_HISTORY_KEY] = true
          nextState.readingBookId = id
          nextState.readingTab = initialTab
        }
        const readingState = { ...nextState, [WORKSPACE_HISTORY_KEY]: true, view: 'reading', bookId: id }
        if (currentHref !== nextHref) window.history.pushState(readingState, '', nextHref)
        else window.history.replaceState(readingState, '', nextHref)
      }
      setSelectedBook(loadedBook)
      setView('reading')
      window.scrollTo({ top: 0, behavior: 'auto' })
    } catch (error) {
      if (attempt !== bookLoadAttempt.current) return
      setBookLoadError({ id, initialTab, message: error instanceof Error ? error.message : '读取书籍详情失败。' })
    } finally {
      if (attempt === bookLoadAttempt.current) setLoadingBookId(null)
    }
  }

  const handleSelectBook = (book: Book, initialTab?: InitialReadingTab) => handleOpenBook(book.id, initialTab)

  const handleOpenAssistantSource = (source: AssistantSource) => {
    pushWorkspaceRoute({
      view: 'reading',
      bookId: source.bookId,
      sourceTarget: {
        kind: source.kind,
        bookId: source.bookId,
        ...(source.recordId ? { recordId: source.recordId } : {}),
        ...(source.phaseId ? { phaseId: source.phaseId } : {}),
        ...(source.questionIndex !== undefined ? { questionIndex: source.questionIndex } : {}),
        ...(source.offset !== undefined ? { offset: source.offset } : {})
      }
    })
  }

  const handleOpenApiSettings = () => {
    setFocusApiConfigurationRequest(request => request + 1)
    pushWorkspaceRoute({ view: 'settings' })
  }

  const handleOpenOnboarding = () => {
    localStorage.removeItem(ONBOARDING_COMPLETED_KEY)
    setShowOnboarding(true)
  }

  const handleOnboardingComplete = () => {
    setShowOnboarding(false)
    localStorage.setItem(TOKENDANCE_WELCOME_KEY, TOKENDANCE_WELCOME_VERSION)
    const persistedSettings = getSettings()
    setSettings(persistedSettings)
  }

  const handleTokenDanceWelcomeComplete = () => {
    setShowTokenDanceWelcome(false)
  }

  const handleTokenDanceMigrationClose = () => {
    setShowTokenDanceMigration(false)
    localStorage.setItem(TOKENDANCE_WELCOME_KEY, TOKENDANCE_WELCOME_VERSION)
  }

  const handleOpenTokenDanceMigration = () => {
    setShowTokenDanceMigration(true)
  }

  const handleOnboardingConfigureApi = () => {
    setFocusApiConfigurationRequest(request => request + 1)
    pushWorkspaceRoute({ view: 'settings' })
  }

  useEffect(() => {
    if (typeof window === 'undefined') return

    const initialRoute = workspaceRouteFromLocation(window.location)
    setSourceTarget(initialRoute.sourceTarget || null)
    window.history.replaceState(
      {
        ...window.history.state,
        [WORKSPACE_HISTORY_KEY]: true,
        ...initialRoute,
        sourceTarget: initialRoute.sourceTarget || null
      },
      '',
      window.location.href
    )

    const handlePopState = () => {
      const route = workspaceRouteFromLocation(window.location)
      setSourceTarget(route.sourceTarget || null)
      if (
        route.view === 'reading' &&
        route.bookId &&
        currentViewRef.current === 'reading' &&
        currentBookIdRef.current === route.bookId
      ) {
        return
      }
      applyWorkspaceRoute(route)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  const lang = settings.language
  const currentWorkspaceHref = view === 'settings'
    ? '/?view=settings'
    : view === 'reading' && selectedBook
      ? workspaceHref('reading', selectedBook.id, sourceTarget)
      : '/'
  const activeStartupPrompt = getActiveStartupPrompt({
    showTokenDanceWelcome,
    showTokenDanceMigration,
    showOnboarding,
    showApiKeyAlert: false
  })

  if (!mounted) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)]" aria-busy="true" aria-label="正在读取本地书架">
        <nav className="border-b border-[var(--border)] bg-[var(--bg-primary)]">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
            <div className="flex items-center gap-3">
              <Skeleton className="h-12 w-12 rounded-lg" />
              <Skeleton className="hidden h-6 w-36 sm:block" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-11 w-24 rounded-lg" />
              <Skeleton className="h-11 w-24 rounded-lg" />
              <Skeleton className="h-11 w-11 rounded-lg" />
            </div>
          </div>
        </nav>
        <main className="mx-auto max-w-6xl px-4 py-8">
          <div className="mb-6 space-y-2">
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-4 w-56" />
          </div>
          <LoadingState type="bookshelf" count={8} lang="zh" />
        </main>
      </div>
    )
  }

  if (initializationError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] px-4">
        <div role="alert" className="card max-w-lg p-8 text-center">
          <AlertTriangle className="mx-auto mb-4 h-12 w-12 text-amber-500" aria-hidden="true" />
          <h1 className="mb-3 text-xl font-bold">学习数据暂时无法读取</h1>
          <p className="mb-6 text-sm leading-6 text-[var(--text-secondary)]">
            为避免把空数据误当成真实书架，应用已暂停加载。请检查网络和登录状态后重试；如有尚未迁移的本机历史数据，请不要清除浏览器网站数据。
          </p>
          <p className="mb-6 break-words text-sm text-[var(--text-secondary)]">具体原因：{initializationError}</p>
          <button type="button" onClick={() => {
            setInitializationError(null)
            setMounted(false)
            setInitializationAttempt(attempt => attempt + 1)
          }} className="btn-primary inline-flex items-center gap-2">
            <RefreshCw size={18} aria-hidden="true" />
            重新读取
          </button>
        </div>
      </div>
    )
  }

  const settingsSections = [
    { id: 'settings-appearance', label: lang === 'zh' ? '外观' : 'Appearance' },
    { id: 'settings-reading', label: lang === 'zh' ? '阅读与练习' : 'Reading & Practice' },
    { id: 'settings-ai', label: lang === 'zh' ? 'AI 配置' : 'AI Setup' },
    { id: 'settings-data', label: lang === 'zh' ? '数据与隐私' : 'Data & Privacy' }
  ]

  const scrollToSettingsSection = (sectionId: string) => {
    setMobileSidebarOpen(false)
    const target = document.getElementById(sectionId)
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <ErrorBoundary lang={lang}>
        <div className="mac-app min-h-screen">
          <AITaskStatus lang={lang} />
          {assistantReady && (
            <AssistantWorkspace
              lang={lang}
              settings={settings}
              books={assistantBooks}
              hideLauncher
              onListening={handleAssistantListening}
              onOpenSettings={handleOpenApiSettings}
              onQuoteAdded={handleSettingsChange}
              onOpenSource={handleOpenAssistantSource}
            />
          )}
          {storageWriteError && (
            <div role="alert" className={`sticky top-0 z-50 border-b px-4 py-3 text-sm ${storageWriteError.code === 'local' ? 'border-amber-500/50 bg-amber-950 text-amber-100' : 'border-red-500/50 bg-red-950 text-red-100'}`}>
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                <span>
                  {lang === 'zh'
                    ? storageWriteError.code === 'payload-too-large'
                      ? '本次内容较大，暂未保存。请先导出备份，或减少单本书的文档内容后再试。'
                      : storageWriteError.code === 'auth'
                        ? '账号登录状态已失效，最新修改暂未保存。请重新登录后再试。'
                        : storageWriteError.code === 'local'
                          ? '浏览器本地存储暂时不可用，最新修改可能无法保留。请检查浏览器存储权限。'
                          : '最新修改尚未确认保存。请保持页面打开，检查网络后重试。'
                    : storageWriteError.code === 'payload-too-large'
                      ? 'This content is too large to save. Export a backup or reduce the document size and try again.'
                      : storageWriteError.code === 'auth'
                        ? 'Your sign-in session expired and recent changes were not saved. Sign in again and retry.'
                        : storageWriteError.code === 'local'
                          ? 'Browser storage is unavailable, so recent changes may not be retained. Check storage permissions.'
                          : 'Recent changes are not confirmed as saved. Keep this page open, check your connection, and retry.'}
                </span>
                {localOnlyMode ? (
                  <button
                    type="button"
                    className="btn-secondary shrink-0 py-2 text-sm"
                    onClick={() => {
                      setOpenDataManagement(true)
                      pushWorkspaceRoute({ view: 'settings' })
                    }}
                  >
                    {lang === 'zh' ? '打开本地数据管理' : 'Open local data management'}
                  </button>
                ) : (
                  <a
                    href="/account?tab=data"
                    className="btn-secondary inline-flex shrink-0 items-center py-2 text-sm"
                  >
                    {lang === 'zh' ? '前往账号数据中心' : 'Open Account Data'}
                  </a>
                )}
              </div>
            </div>
          )}
          <div className="mac-workspace" data-sidebar-collapsed={sidebarCollapsed} data-drawer-open={mobileSidebarOpen}>
            <aside
              id="workspace-sidebar"
              ref={sidebarRef}
              className="mac-sidebar"
              role={compact && mobileSidebarOpen ? 'dialog' : undefined}
              aria-modal={compact && mobileSidebarOpen ? true : undefined}
              aria-label={lang === 'zh' ? '工作区侧栏' : 'Workspace sidebar'}
            >
              <div className="mac-sidebar-brand">
                <button type="button" onClick={() => pushWorkspaceRoute({ view: 'bookshelf' })} className="mac-brand-link" aria-label={lang === 'zh' ? '返回书架首页' : 'Return to bookshelf home'}>
                  <Image src="/icon-192.png" alt="" width={36} height={36} priority />
                  <span><strong>{t(lang, 'app.title')}</strong>{lang === 'zh' && <small>Feynman Reader</small>}</span>
                </button>
                <button type="button" ref={sidebarCloseRef} className="icon-button mac-sidebar-close" onClick={() => setMobileSidebarOpen(false)} aria-label={lang === 'zh' ? '关闭侧栏' : 'Close sidebar'}><X size={17} aria-hidden="true" /></button>
              </div>
              <div role="navigation" aria-label={lang === 'zh' ? '书库' : 'Library'}>
                {view !== 'bookshelf' && (
                  <button type="button" className="mac-side-item" onClick={() => pushWorkspaceRoute({ view: 'bookshelf' })}>
                    <AppIcon name="library" size={18} /><span>{t(lang, 'nav.bookshelf')}</span>
                  </button>
                )}
                {view === 'settings' && (
                  <>
                    <h2 className="mac-sidebar-label">{lang === 'zh' ? '设置目录' : 'Settings sections'}</h2>
                    {settingsSections.map(section => (
                      <button
                        key={section.id}
                        type="button"
                        className="mac-side-item"
                        onClick={() => scrollToSettingsSection(section.id)}
                      >
                        <span>{section.label}</span>
                      </button>
                    ))}
                  </>
                )}
                <div ref={setShelfSidebar} />
              </div>
              <div className="mac-sidebar-footer">
                <button type="button" className="mac-side-item" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => pushWorkspaceRoute({ view: 'settings' })}>
                  <AppIcon name="settings" size={18} /><span>{t(lang, 'nav.settings')}</span>
                </button>
                <button type="button" className="mac-side-item" onClick={() => { setMobileSidebarOpen(false); handleOpenOnboarding() }}>
                  <CircleHelp size={18} aria-hidden="true" /><span>{lang === 'zh' ? '使用引导' : 'Guide'}</span>
                </button>
                <div className="mac-sidebar-links">
                  <a href={APP_ROUTES.website} className="icon-button" aria-label={lang === 'zh' ? '访问官网' : 'Open the website'} data-tip={lang === 'zh' ? '访问官网' : 'Website'}><ExternalLink size={16} aria-hidden="true" /></a>
                  <a href="https://github.com/HachikoJ/Feynman-Reader" target="_blank" rel="noopener noreferrer" className="icon-button" aria-label={lang === 'zh' ? '访问 GitHub 开源项目' : 'Open the GitHub repository'} data-tip="GitHub"><GitHubMark /></a>
                </div>
              </div>
            </aside>
            {mobileSidebarOpen && <button type="button" tabIndex={-1} className="mac-sidebar-scrim" aria-label={lang === 'zh' ? '关闭工作区侧栏' : 'Close workspace sidebar'} onClick={() => setMobileSidebarOpen(false)} />}
            <div className="mac-workspace-content" ref={contentRef}>
              <nav className="mac-app-toolbar" data-scrolled={toolbarScrolled} aria-label={lang === 'zh' ? '工作区工具栏' : 'Workspace toolbar'}>
                <div className="mac-app-toolbar-inner">
                  <div className="mac-app-toolbar-start">
                    <button type="button" ref={sidebarToggleRef} onClick={() => compact ? setMobileSidebarOpen(open => !open) : setSidebarCollapsed(closed => !closed)} className="icon-button mac-glass" aria-label={lang === 'zh' ? '切换侧栏' : 'Toggle sidebar'} aria-controls="workspace-sidebar" aria-expanded={compact ? mobileSidebarOpen : !sidebarCollapsed} aria-keyshortcuts="Meta+. Control+." data-tip={lang === 'zh' ? '切换侧栏 (⌘.)' : 'Toggle sidebar (⌘.)'}>
                      <PanelLeft size={17} aria-hidden="true" />
                    </button>
                    {(view === 'reading' || (view === 'settings' && sidebarCollapsed)) && (
                      <button type="button" className="icon-button mac-glass" aria-label={lang === 'zh' ? '返回书架' : 'Return to bookshelf'} data-tip={lang === 'zh' ? '返回书架' : 'Back to bookshelf'} onClick={() => pushWorkspaceRoute({ view: 'bookshelf' })}>
                        <ArrowLeft size={17} aria-hidden="true" />
                      </button>
                    )}
                    {view === 'bookshelf'
                      ? <><button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'auto' })} className="mac-app-location mac-desktop-location" aria-current="page">{t(lang, 'nav.bookshelf')}</button><span className="mac-app-location mac-mobile-location">{t(lang, 'nav.bookshelf')}</span></>
                      : <span className="mac-app-location">{view === 'settings' ? t(lang, 'nav.settings') : selectedBook?.name}</span>}
                  </div>
                  <div className="mac-app-toolbar-end">
                    <div className="mac-shelf-toolbar-slot" ref={setShelfToolbar} />
                    <button
                      type="button"
                      className="icon-button mac-glass hidden sm:inline-flex"
                      onClick={handleToggleAssistant}
                      aria-label={lang === 'zh' ? '打开或收起费曼小助手' : 'Toggle Feynman Assistant'}
                      data-tip={lang === 'zh' ? '费曼小助手' : 'Feynman Assistant'}
                    >
                      <Sparkles size={17} aria-hidden="true" />
                    </button>
                    <details ref={appearancePopoverRef} className="mac-appearance-popover" onBlur={event => {
                      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
                    }} onKeyDown={event => {
                      if (event.key !== 'Escape' || !event.currentTarget.open) return
                      event.stopPropagation()
                      event.currentTarget.open = false
                      event.currentTarget.querySelector('summary')?.focus()
                    }}>
                      <summary className="icon-button mac-glass" aria-label={lang === 'zh' ? '外观选项' : 'Appearance options'} data-tip={lang === 'zh' ? '外观选项' : 'Appearance options'}><Sun size={17} aria-hidden="true" /></summary>
                      <div className="mac-appearance-sheet mac-glass">
                        <MacAppearanceControls
                          appearance={appearance}
                          onChange={updateAppearance}
                          lang={lang}
                          theme={settings.theme}
                          onThemeChange={nextTheme => setSettings(current => ({ ...current, theme: nextTheme }))}
                        />
                      </div>
                    </details>
                    {view !== 'settings' && <button type="button" className="icon-button mac-glass mac-collapsed-settings" aria-label={t(lang, 'nav.settings')} onClick={() => pushWorkspaceRoute({ view: 'settings' })}><AppIcon name="settings" size={17} /></button>}
                    <AccountEntry lang={lang} returnTo={currentWorkspaceHref} />
                  </div>
                </div>
              </nav>

        <AccountCloudNotice lang={lang} hidden={activeStartupPrompt !== null} returnTo={currentWorkspaceHref} />

        {/* Main Content */}
        <main id="workspace-main" className="mac-workspace-main" data-view={view}>
          {bookLoadError && (
            <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-4 text-sm text-[var(--status-danger-fg)]">
              <div className="min-w-0 flex-1 break-words">
                <p className="font-medium">{lang === 'zh' ? '书籍详情暂时无法读取' : 'Book details could not be loaded'}</p>
                <p className="mt-1">{bookLoadError.message}</p>
              </div>
              <button type="button" className="btn-secondary inline-flex shrink-0 items-center gap-2 text-sm" onClick={() => void handleOpenBook(bookLoadError.id, bookLoadError.initialTab)}>
                <RefreshCw size={16} aria-hidden="true" />
                {lang === 'zh' ? '重新读取' : 'Retry'}
              </button>
            </div>
          )}
          {loadingBookId && <p role="status" className="mb-4 text-sm text-[var(--text-secondary)]">{lang === 'zh' ? '正在读取书籍详情...' : 'Loading book details...'}</p>}
          {view === 'bookshelf' && !selectedBook && (
            <Bookshelf key={bookshelfKey} lang={lang} onSelectBook={handleSelectBook} onOpenSettings={handleOpenApiSettings}
              sidebarSlot={shelfSidebar} toolbarSlot={shelfToolbar} dockSlot={phone ? shelfDock : null} onSidebarSelection={() => setMobileSidebarOpen(false)} focusSearchRequest={focusSearchRequest} />
          )}

          {view === 'reading' && selectedBook && (
            <ReadingView
              key={selectedBook.id}
              book={selectedBook}
              apiKey={settings.apiKey}
              lang={lang}
              quotes={settings.quotes}
              sourceTarget={sourceTarget}
              onBack={() => {
                pushWorkspaceRoute({ view: 'bookshelf' }) // 强制刷新书架以显示最新数据
              }}
              onOpenSettings={handleOpenApiSettings}
              onQuoteAdded={handleSettingsChange}
            />
          )}

          {view === 'settings' && (
            <Settings
              onSettingsChange={handleSettingsChange}
              appearanceControls={(
                <MacAppearanceControls
                  appearance={appearance}
                  onChange={updateAppearance}
                  lang={lang}
                  theme={settings.theme}
                  onThemeChange={nextTheme => setSettings(current => ({ ...current, theme: nextTheme }))}
                />
              )}
              openDataManagement={openDataManagement}
              focusApiConfigurationRequest={focusApiConfigurationRequest}
              onOpenMigrationNotice={handleOpenTokenDanceMigration}
              onBackupCompleted={() => {
                setOpenDataManagement(false)
              }}
            />
          )}
        </main>

        {/* Footer — hidden in Reading focus mode to preserve calm reading space */}
        {view !== 'reading' && (
        <footer className="mac-workspace-footer mt-12 border-t border-[var(--border)]">
          <div className="max-w-6xl mx-auto px-4 pt-6 pb-24 sm:pb-12">
            {/* TokenDance 是本产品的特别支持方，独立成带以建立明确的品牌层级。 */}
            <section aria-labelledby="tokendance-support-title" className="brand-offer tokendance-surface px-4 py-5 sm:px-5">
              <div className="grid min-w-0 items-center gap-5 md:grid-cols-[200px_minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <p className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                    {lang === 'zh' ? '特别支持' : 'Special support'}
                  </p>
                  <TokenDanceLogo className="h-9 w-auto max-w-[180px] object-contain" />
                </div>
                <div className="min-w-0">
                  <h3 id="tokendance-support-title" className="font-semibold text-[var(--text-primary)]">
                    {lang === 'zh' ? 'AI 接入、Token 支付与限时优惠支持' : 'AI access, Token payments, and limited-time savings'}
                  </h3>
                  <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
                    {lang === 'zh'
                      ? <>TokenDance / TokenPay 提供 AI Key 快速授权、智能路由、余额查询与充值服务。<strong className="brand-emphasis-coral">DeepSeek V4 Flash 峰时火山方舟端口限时优惠最高约省 20%。</strong></>
                      : <>TokenDance / TokenPay provides fast AI key authorization, smart routing, balance checks, and top-ups. <strong className="brand-emphasis-coral">DeepSeek V4 Flash offers limited-time savings of up to about 20% on the Volcengine Ark route at peak hours.</strong></>}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                    {lang === 'zh'
                      ? 'AI 需自行配置 TokenDance API Key，调用费用由你的 TokenDance 账户承担。价格、适用线路及活动期限以 TokenDance 实时价目、通知和账户账单为准。'
                      : 'AI requires your own TokenDance API key, and usage is charged to your TokenDance account. Prices, eligible routes, and offer dates follow TokenDance live pricing, notices, and your account bill.'}
                  </p>
                </div>
                <a
                  href={TOKENDANCE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tokendance-button-secondary inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-primary)]"
                >
                  {lang === 'zh' ? '查看实时价目' : 'View live pricing'}
                  <ExternalLink size={15} aria-hidden="true" />
                </a>
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 py-6 text-center md:grid-cols-[minmax(0,1fr)_minmax(0,300px)_minmax(0,1fr)] md:items-center md:gap-5 md:text-left lg:grid-cols-[minmax(0,1fr)_360px_minmax(0,1fr)]">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  {lang === 'zh' ? '费曼读书助手' : 'Feynman Reader'}
                </p>
                <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                  {lang === 'zh' ? '以教代学，让每一次阅读真正沉淀' : 'Learn by teaching, and make every read stick'}
                </p>
              </div>

              <WatchaProductBadge lang={lang} />

              <div className="min-w-0 text-center text-xs text-[var(--text-secondary)] md:justify-self-end md:text-right">
                <p className="leading-5">© 2026 {lang === 'zh' ? '费曼读书助手 · MIT 开源' : 'Feynman Reader · MIT licensed'}</p>
                <a
                  href="https://beian.miit.gov.cn/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex min-h-0 items-center leading-5 hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  粤ICP备2025449309号-2
                </a>
              </div>
            </div>
          </div>
        </footer>
        )}

            </div>
          </div>
          <div ref={dockRef} className="mac-mobile-dock mac-glass" role="navigation" aria-label={lang === 'zh' ? '快捷导航' : 'Quick navigation'}>
            <button type="button" aria-current={view === 'bookshelf' ? 'page' : undefined} onClick={() => view === 'bookshelf' ? window.scrollTo({ top: 0, behavior: 'auto' }) : pushWorkspaceRoute({ view: 'bookshelf' })}>
              <AppIcon name="library" size={17} /><span>{t(lang, 'nav.bookshelf')}</span>
            </button>
            <div ref={setShelfDock} className="contents" />
            <button type="button" onClick={handleToggleAssistant} aria-label={lang === 'zh' ? '费曼小助手' : 'Feynman Assistant'}>
              <Sparkles size={17} aria-hidden="true" /><span>{lang === 'zh' ? '小助手' : 'Assistant'}</span>
            </button>
            <button type="button" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => pushWorkspaceRoute({ view: 'settings' })}>
              <AppIcon name="settings" size={17} /><span>{t(lang, 'nav.settings')}</span>
            </button>
          </div>

        {/* P0 新增：新手引导 */}
        {activeStartupPrompt === 'tokendance-welcome' && (
          <TokenDanceWelcome lang={lang} onContinue={handleTokenDanceWelcomeComplete} />
        )}

        {activeStartupPrompt === 'tokendance-migration' && (
          <TokenDanceMigrationNotice
            lang={lang}
            onClose={handleTokenDanceMigrationClose}
            onOpenSettings={handleOpenApiSettings}
          />
        )}

        {activeStartupPrompt === 'onboarding' && (
          <Onboarding
            lang={lang}
            aiConfigured={isAIConfigurationComplete(settings)}
            onComplete={handleOnboardingComplete}
            onConfigureApi={handleOnboardingConfigureApi}
          />
        )}

        {/* Back to Top Button */}
        <BackToTop />

        {/* P1 新增：撤销/重做控制 */}
        <UndoRedoControls lang={lang} />
      </div>
    </ErrorBoundary>
  )
}

export default function ReaderWorkspace() {
  return (
    <AuthGuard>
      <ReaderWorkspaceContent />
    </AuthGuard>
  )
}
