'use client'

import { useState, useEffect, useRef, type ReactNode, type RefObject } from 'react'
import styles from './PreferenceSurfaces.module.css'
import { keepTaskDialogFocus, useTaskDialogFocus } from './useTaskDialogFocus'
import Image from 'next/image'
import WatchaLogo from './WatchaLogo'
import QRCode from 'qrcode'
import {
  ArrowUpRight,
  AlertTriangle,
  Check,
  CircleCheck,
  CircleX,
  Database,
  Download,
  Eye,
  EyeOff,
  FileText,
  Gauge,
  HardDrive,
  Languages,
  LogIn,
  Mail,
  MessageCircle,
  Monitor,
  Moon,
  Pencil,
  Quote,
  Sun,
  Trash2,
  Upload,
  X,
  Wallet,
  RefreshCw,
  ExternalLink,
  Megaphone,
  Sparkles
} from 'lucide-react'
import {
  AppSettings,
  CustomQuote,
  SERVER_MANAGED_API_KEY,
  getBooks,
  getSettings,
  getAIUsageRecords,
  getBookLists,
  getBookRelations,
  getAIUsageSummary,
  saveBooks,
  saveSetting,
  saveSettings,
  downloadDataBackup,
  previewImportBackupFiles,
  applyImportData,
  getDataStats,
  ExportData,
  resetStoreCache,
  flushPendingStoreWrites,
  flushPendingSettingsWrites,
  initializeStore,
  reloadBooksFromPersistence,
  replaceBookOrganization,
  reloadBookOrganizationFromPersistence,
  reloadSettingsFromPersistence,
  replaceAIUsageRecords,
  subscribeToAIUsage
} from '@/lib/store'
import { deleteApiKey as deleteAccountApiKey, isLocalAuthBypassEnabled, saveApiKey as saveAccountApiKey } from '@/lib/accountClient'
import { logger } from '@/lib/logger'
import TokenDanceLogo from './TokenDanceLogo'
import { Language, t } from '@/lib/i18n'
import { privacyPolicyContent } from '@/lib/privacyPolicy'
import { defaultQuotesZh, defaultQuotesEn, localizePresetQuotes } from './LoadingQuotes'
import { LAST_BACKUP_AT_KEY } from '@/lib/backupReminder'
import { validateApiKey } from '@/lib/validation'
import { DEEPSEEK_API_KEY_INVALID, validateDeepSeekApiKey } from '@/lib/deepseek'
import { AI_REQUEST_CANCELLED, AI_TASK_BUSY } from '@/lib/aiRequestManager'
import { showAppConfirm } from '@/lib/appDialog'
import { clearTokendanceOAuthState, createTokendanceAuthorizationUrl, exchangeTokendanceCode, fetchTokendanceBalance, createTokendancePaymentSession, getTokendancePaymentSession, isTokendanceOAuthCancellation, type TokendanceBalance, type TokendancePaymentSession } from '@/lib/tokendance'
import { deepSeekSunsetMessage, isDeepSeekOfficialEnabled, isTokenDanceEnabled, tokenDanceUnavailableMessage } from '@/lib/aiProviderPolicy'
import { DEEPSEEK_OFFICIAL_CHANNEL_SUNSET } from '@/lib/deepseek'
import { isAIConfigurationComplete } from '@/lib/startupPrompt'
import { useAccountAccess } from './AuthGuard'
import { DEFAULT_READER_FONT_SIZE, MIN_READER_FONT_SIZE, MAX_READER_FONT_SIZE, readReaderFontSize, storeReaderFontSize } from '@/lib/readingAppearance'
import { WORKSPACE_APPEARANCE_KEY } from '@/lib/workspaceAppearance'

// Keep tests and older integrations that mock the store without the scoped
// helper working; production uses the settings-only queue.
const flushSettingsWrites = (): Promise<void> => (
  typeof flushPendingSettingsWrites === 'function'
    ? flushPendingSettingsWrites()
    : flushPendingStoreWrites()
)

// P0 新增：IndexedDB 支持
import {
  getDatabaseStats,
  migrateFromLocalStorage
} from '@/lib/db'

interface Props {
  onSettingsChange: (settings: AppSettings) => void
  openDataManagement?: boolean
  focusApiConfigurationRequest?: number
  onBackupCompleted?: () => void
  onOpenMigrationNotice?: () => void
  appearanceControls?: ReactNode
}

function PreferenceDialog({ children, className, label, labelledBy, initialFocus, onClose, priority }: {
  children: ReactNode
  className: string
  label?: string
  labelledBy?: string
  initialFocus?: RefObject<HTMLElement>
  onClose: () => void
  priority?: boolean
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useTaskDialogFocus(dialogRef, initialFocus)

  return (
    <div className={priority ? 'modal-overlay z-[60]' : 'modal-overlay'} onClick={event => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`modal-content mac-dialog ${className}`}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          } else {
            keepTaskDialogFocus(event)
          }
        }}
      >
        {children}
      </div>
    </div>
  )
}

export default function Settings({
  onSettingsChange,
  openDataManagement = false,
  focusApiConfigurationRequest = 0,
  onBackupCompleted,
  onOpenMigrationNotice,
  appearanceControls
}: Props) {
  const { checking: checkingAccount, hasSignedInAccount, requestLogin } = useAccountAccess()
  const watchaOAuthEnabled = process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED === 'true'
  const tokendanceEnabled = isTokenDanceEnabled()
  const deepSeekOfficialEnabled = isDeepSeekOfficialEnabled()
  const localOnlyMode = !hasSignedInAccount && isLocalAuthBypassEnabled()
  const [settings, setSettings] = useState<AppSettings>({
    apiKey: '',
    aiProvider: 'tokendance',
    language: 'zh',
    theme: 'light',
    hideApiKeyAlert: false,
    quotes: [],
    quotesInitialized: false
  })
  const [readerFontSize, setReaderFontSize] = useState(DEFAULT_READER_FONT_SIZE)
  const [showKey, setShowKey] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [updatingAiPrivacy, setUpdatingAiPrivacy] = useState(false)
  const [savingQuickSetting, setSavingQuickSetting] = useState(false)
  const [quickSettingError, setQuickSettingError] = useState<string | null>(null)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [apiKeyConsentError, setApiKeyConsentError] = useState<string | null>(null)
  const [apiActionStatus, setApiActionStatus] = useState<string | null>(null)
  const [tokendanceOAuthNotice, setTokendanceOAuthNotice] = useState<string | null>(null)
  const [tokendanceBalance, setTokendanceBalance] = useState<TokendanceBalance | null>(null)
  const [loadingTokendanceBalance, setLoadingTokendanceBalance] = useState(false)
  const [tokendancePayment, setTokendancePayment] = useState<TokendancePaymentSession | null>(null)
  const [tokendancePaymentQr, setTokendancePaymentQr] = useState<string | null>(null)
  const [creatingTokendancePayment, setCreatingTokendancePayment] = useState(false)
  const [tokendanceAmount, setTokendanceAmount] = useState('10')
  const [tokendanceOAuthLoading, setTokendanceOAuthLoading] = useState(false)
  const [confirmingApiKeyDeletion, setConfirmingApiKeyDeletion] = useState(false)
  const [showAiConfiguration, setShowAiConfiguration] = useState(true)
  const [showConsentPolicy, setShowConsentPolicy] = useState(false)
  const [themeMode, setThemeMode] = useState<'light' | 'dark' | 'system'>('light')
  const [newQuoteText, setNewQuoteText] = useState('')
  const [newQuoteAuthor, setNewQuoteAuthor] = useState('')
  const [showQuoteManager, setShowQuoteManager] = useState(false)
  const [quoteStatus, setQuoteStatus] = useState<string | null>(null)
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editText, setEditText] = useState('')
  const [editAuthor, setEditAuthor] = useState('')

  // 数据导出/导入相关状态
  const [showDataManagement, setShowDataManagement] = useState(false)
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [pendingBackupDownload, setPendingBackupDownload] = useState<{
    fileCount: number
    format: 'json' | 'multipart'
  } | null>(null)
  const [showImportModal, setShowImportModal] = useState(false)
  const [importFiles, setImportFiles] = useState<File[]>([])
  const [importPreview, setImportPreview] = useState<ExportData | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [importOptions, setImportOptions] = useState({
    importSettings: true,
    importBooks: true,
    mergeBooks: true
  })
  const [importing, setImporting] = useState(false)
  const [readingImport, setReadingImport] = useState(false)
  const [dataStats, setDataStats] = useState({
    totalBooks: 0,
    totalNotes: 0,
    totalPractices: 0,
    totalQARecords: 0,
    dataSize: '0 B'
  })
  const [dataStatsError, setDataStatsError] = useState(false)
  const [aiUsageSummary, setAIUsageSummary] = useState(() => getAIUsageSummary())
  const [dataOperationStatus, setDataOperationStatus] = useState<{
    message: string
    type: 'success' | 'error' | 'info'
  } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const apiKeyInputRef = useRef<HTMLInputElement>(null)
  const aiConsentRef = useRef<HTMLButtonElement>(null)
  const consentAcceptRef = useRef<HTMLButtonElement>(null)
  const paymentPollTimerRef = useRef<number | null>(null)
  const isMountedRef = useRef(true)

  // P0 新增：IndexedDB 相关状态
  const [dbInfo, setDbInfo] = useState<{
    usingIndexedDB: boolean
    needsMigration: boolean
    booksCount: number
    dbSize: string
    dataVersion: number
  }>({
    usingIndexedDB: false,
    needsMigration: false,
    booksCount: 0,
    dbSize: '0 B',
    dataVersion: 1
  })
  const [migrating, setMigrating] = useState(false)
  const [clearingData, setClearingData] = useState(false)
  const settingsSaveInFlightRef = useRef(false)
  const dataOperationInFlightRef = useRef(false)
  const importReadTokenRef = useRef(0)
  const handledApiConfigurationRequestRef = useRef(0)
  const handledTokendanceCallbackRef = useRef<string | null>(null)

  const requireAccountForApi = () => {
    if (checkingAccount) return false
    if (hasSignedInAccount) return true
    const providerLabel = tokendanceEnabled ? 'TokenDance' : deepSeekOfficialEnabled ? 'DeepSeek 官方' : 'AI'
    requestLogin(settings.language === 'zh'
      ? watchaOAuthEnabled ? `请先使用【观猹】登录。登录成功后，才能配置 ${providerLabel} API Key，并将密钥加密保存到当前账号。` : `请先登录账号。登录成功后，才能配置 ${providerLabel} API Key，并将密钥加密保存到当前账号。`
      : watchaOAuthEnabled ? `Sign in with Watcha first. After sign-in, you can configure a ${providerLabel} API key and save it encrypted to the current account.` : `Sign in first. After sign-in, you can configure a ${providerLabel} API key and save it encrypted to the current account.`, '/?view=settings')
    return false
  }

  useEffect(() => {
    isMountedRef.current = true
    setReaderFontSize(readReaderFontSize())
    try {
      const savedAppearance = JSON.parse(localStorage.getItem(WORKSPACE_APPEARANCE_KEY) ?? 'null')
      if (savedAppearance && typeof savedAppearance === 'object' && savedAppearance.followSystem === true) {
        setThemeMode('system')
      } else {
        const currentTheme = getSettings().theme
        setThemeMode(currentTheme === 'dark' ? 'dark' : 'light')
      }
    } catch {
      const currentTheme = getSettings().theme
      setThemeMode(currentTheme === 'dark' ? 'dark' : 'light')
    }
    return () => {
      isMountedRef.current = false
      if (paymentPollTimerRef.current !== null) {
        window.clearTimeout(paymentPollTimerRef.current)
        paymentPollTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let loaded = getSettings()

    if (!loaded.quotesInitialized || loaded.quotes.length === 0) {
      const defaultQuotes = loaded.language === 'zh' ? defaultQuotesZh : defaultQuotesEn
      loaded = { ...loaded, quotes: [...defaultQuotes], quotesInitialized: true }
      saveSettings(loaded)
      void flushPendingStoreWrites().catch(async error => {
        logger.error('Failed to initialize default quotes:', error)
        const restored = await reloadSettingsFromPersistence().catch(() => null)
        if (!cancelled && restored) setSettings(restored)
      })
    } else {
      const localizedQuotes = localizePresetQuotes(loaded.quotes, loaded.language)
      if (localizedQuotes !== loaded.quotes) {
        loaded = { ...loaded, quotes: localizedQuotes }
        saveSettings(loaded)
        void flushPendingStoreWrites().catch(async error => {
          logger.error('Failed to localize default quotes:', error)
          const restored = await reloadSettingsFromPersistence().catch(() => null)
          if (!cancelled && restored) setSettings(restored)
        })
      }
    }

    setSettings(loaded)
    setShowAiConfiguration(!isAIConfigurationComplete(loaded))
    setSettingsLoaded(true)

    // Data size calculation serializes the current store. Keep it outside the
    // settings screen's first paint so opening Settings remains immediate.
    if (typeof window !== 'undefined') {
      const loadStats = () => {
        if (cancelled) return
        try {
          setDataStats(getDataStats())
          setDataStatsError(false)
        } catch (e) {
          logger.error('Failed to get data stats:', e)
          setDataStatsError(true)
        }
      }
      const idleWindow = window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
        cancelIdleCallback?: (handle: number) => void
      }
      const idleHandle = idleWindow.requestIdleCallback?.(loadStats, { timeout: 1000 })
      const timerHandle = idleHandle === undefined ? window.setTimeout(loadStats, 0) : null

      // P0 新增：获取 IndexedDB 信息
      loadDbInfo()
      const savedBackupAt = Number(localStorage.getItem(LAST_BACKUP_AT_KEY))
      setLastBackupAt(Number.isFinite(savedBackupAt) && savedBackupAt > 0 ? savedBackupAt : null)
      return () => {
        cancelled = true
        if (idleHandle !== undefined) idleWindow.cancelIdleCallback?.(idleHandle)
        if (timerHandle !== null) window.clearTimeout(timerHandle)
      }
    }
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || !settingsLoaded) return
    const params = new URLSearchParams(window.location.search)
    if (params.get('tokendance_callback') !== '1') return
    const code = params.get('code')?.trim()
    const oauthError = params.get('error')?.trim()
    const oauthErrorDescription = params.get('error_description')?.trim()
    const oauthErrorValue = oauthError || oauthErrorDescription
    const removeCallbackParams = () => {
      const destination = new URL(window.location.href)
      for (const parameter of ['code', 'state', 'tokendance_callback', 'error', 'error_description', 'error_uri']) destination.searchParams.delete(parameter)
      destination.searchParams.set('view', 'settings')
      window.history.replaceState({}, '', `${destination.pathname}${destination.search}${destination.hash}`)
    }
    if (oauthErrorValue || !code) {
      const callbackId = JSON.stringify(['oauth-result', oauthErrorValue || 'missing-code', params.get('state')])
      if (handledTokendanceCallbackRef.current === callbackId) return
      handledTokendanceCallbackRef.current = callbackId
      clearTokendanceOAuthState()
      setTokendanceOAuthLoading(false)
      setApiKeyConsentError(null)
      setApiActionStatus(null)
      setTokendanceOAuthNotice(isTokendanceOAuthCancellation(oauthErrorValue)
        ? (settings.language === 'zh' ? '已取消 TokenDance 授权，API Key 未发生变化。准备好后可以重新点击“授权 TokenDance”。' : 'TokenDance authorization was cancelled. Your API key was not changed. Select Authorize TokenDance when you are ready to try again.')
        : (settings.language === 'zh' ? 'TokenDance 授权未完成，API Key 未发生变化，请重新尝试。' : 'TokenDance authorization did not complete. Your API key was not changed. Try again.'))
      removeCallbackParams()
      return
    }
    if (checkingAccount) return
    if (!hasSignedInAccount) {
      requestLogin(settings.language === 'zh'
        ? `TokenDance AI 授权必须绑定到已登录账号。请先${watchaOAuthEnabled ? '使用观猹' : ''}登录，再重新发起授权。`
        : `TokenDance AI authorization must be linked to a signed-in account. Sign in${watchaOAuthEnabled ? ' with Watcha' : ''}, then start authorization again.`, '/?view=settings')
      return
    }
    const callbackId = JSON.stringify([code, params.get('state')])
    if (handledTokendanceCallbackRef.current === callbackId) return
    handledTokendanceCallbackRef.current = callbackId
    setShowAiConfiguration(true)
    setTokendanceOAuthLoading(true)
    setApiKeyConsentError(null)
    void exchangeTokendanceCode(code, params.get('state'))
      .then(async key => {
        // The authorization code is single-use. Preserve the key in the vault
        // before allowing navigation; never persist the plaintext in settings.
        setSettings(current => ({ ...current, apiKey: key, aiProvider: 'tokendance' }))
        await saveAccountApiKey(key, 'tokendance')
        const persisted = { ...getSettings(), apiKey: SERVER_MANAGED_API_KEY, aiProvider: 'tokendance' as const }
        saveSettings(persisted)
        await flushSettingsWrites()
        setSettings(current => ({ ...current, apiKey: SERVER_MANAGED_API_KEY, aiProvider: 'tokendance' }))
        onSettingsChange(persisted)
        setSaved(false)
        setApiKeyConsentError(null)
        setTokendanceOAuthNotice(null)
        setApiActionStatus(persisted.language === 'zh' ? 'TokenDance 授权已保存。确认数据传输后，点击“验证并启用 AI”。' : 'TokenDance authorization saved. Confirm data transfer, then select Verify and enable AI.')
        const destination = new URL(window.location.href)
        for (const parameter of ['code', 'state', 'tokendance_callback']) destination.searchParams.delete(parameter)
        destination.searchParams.set('view', 'settings')
        window.history.replaceState({}, '', `${destination.pathname}${destination.search}${destination.hash}`)
      })
      .catch(() => setApiKeyConsentError(settings.language === 'zh'
        ? 'TokenDance 授权未能完成接收或保存，请重试“授权 TokenDance”。'
        : 'TokenDance authorization could not be received or saved. Select Authorize TokenDance to try again.'))
      .finally(() => setTokendanceOAuthLoading(false))
  }, [checkingAccount, hasSignedInAccount, onSettingsChange, requestLogin, settings.language, settingsLoaded, watchaOAuthEnabled])

  useEffect(() => subscribeToAIUsage(() => {
    setAIUsageSummary(getAIUsageSummary())
    try {
      setDataStats(getDataStats())
    } catch (error) {
      logger.warn('Failed to refresh data size after AI usage update:', error)
    }
  }), [])

  useEffect(() => {
    let cancelled = false
    setTokendancePaymentQr(null)
    if (!tokendancePayment?.payment_url) return

    void QRCode.toDataURL(tokendancePayment.payment_url, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M'
    }).then(dataUrl => {
      if (!cancelled) setTokendancePaymentQr(dataUrl)
    }).catch(error => {
      logger.warn('Unable to render TokenDance payment QR code.', error)
    })

    return () => {
      cancelled = true
    }
  }, [tokendancePayment?.payment_url])

  useEffect(() => {
    if (openDataManagement) {
      if (!localOnlyMode) window.location.assign('/account?tab=data')
      else setShowDataManagement(true)
    }
  }, [openDataManagement, localOnlyMode])

  useEffect(() => {
    if (
      !settingsLoaded ||
      focusApiConfigurationRequest <= 0 ||
      handledApiConfigurationRequestRef.current === focusApiConfigurationRequest
    ) return
    handledApiConfigurationRequestRef.current = focusApiConfigurationRequest
    setShowAiConfiguration(true)

    if (!hasSignedInAccount) {
      requireAccountForApi()
      return
    }

    const apiKeyMissing = settings.apiKey.trim().length === 0
    const configuredProvider = tokenDanceOnly ? 'tokendance' : activeProvider
    const apiKeyValidation = validateApiKey(settings.apiKey)
    const missingConsent = settings.apiKey.trim().length > 0 && !settings.aiDataConsent
    const configurationError = apiKeyMissing
      ? (settings.language === 'zh' ? `请先填写 ${configuredProvider === 'tokendance' ? 'TokenDance' : 'DeepSeek'} API Key，并在勾选同意后保存。` : `Add your ${configuredProvider === 'tokendance' ? 'TokenDance' : 'DeepSeek'} API key, confirm consent, and save it first.`)
      : !apiKeyValidation.valid
        ? (settings.language === 'zh' ? 'API Key 格式不正确，请检查后重新保存。' : 'The API key format is invalid. Check it and save again.')
      : missingConsent
        ? (settings.language === 'zh' ? '使用 AI 功能前，请先确认 AI 数据传输同意。' : 'Confirm AI data transfer consent before using AI features.')
        : null

    setApiKeyConsentError(configurationError)
    if (!configurationError) return

    requestAnimationFrame(() => {
      const target = missingConsent ? aiConsentRef.current : apiKeyInputRef.current
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target?.focus()
    })
  }, [checkingAccount, focusApiConfigurationRequest, hasSignedInAccount, settings.aiDataConsent, settings.apiKey, settings.language, settingsLoaded])

  // P0 新增：加载 IndexedDB 信息
  async function loadDbInfo() {
    try {
      const hasLocalStorageData = !!(localStorage.getItem('feynman-settings') || localStorage.getItem('feynman-books'))
      const migrationFlag = localStorage.getItem('feynman-indexedb-migrated')
      const usingIndexedDB = migrationFlag === 'true' || !hasLocalStorageData

      if (usingIndexedDB) {
        const stats = await getDatabaseStats()
        setDbInfo({
          usingIndexedDB: true,
          needsMigration: false,
          booksCount: stats.booksCount,
          dbSize: stats.dbSize.formatted,
          dataVersion: stats.dataVersion
        })
      } else {
        setDbInfo({
          usingIndexedDB: false,
          needsMigration: hasLocalStorageData,
          booksCount: dataStats.totalBooks,
          dbSize: dataStats.dataSize,
          dataVersion: 1
        })
      }
    } catch (e) {
      logger.error('Failed to load DB info:', e)
    }
  }

  // P0 新增：执行迁移
  async function handleMigration() {
    if (dataOperationInFlightRef.current) return
    dataOperationInFlightRef.current = true
    setMigrating(true)
    setDataOperationStatus(null)
    try {
      const result = await migrateFromLocalStorage()
      if (result.success) {
        localStorage.setItem('feynman-indexedb-just-migrated', 'true')
        resetStoreCache()
        await initializeStore()
        const migratedSettings = getSettings()
        setSettings(migratedSettings)
        onSettingsChange(migratedSettings)
        setDataStats(getDataStats())
        await loadDbInfo()
        setDataOperationStatus({
          message: lang === 'zh'
            ? `迁移成功，已迁移 ${result.migratedBooks} 本书。`
            : `Migration completed. ${result.migratedBooks} books migrated.`,
          type: 'success'
        })
      } else {
        setDataOperationStatus({
          message: lang === 'zh'
            ? '迁移部分失败：' + result.errors.join(', ')
            : 'Migration partially failed: ' + result.errors.join(', '),
          type: 'error'
        })
      }
    } catch (e) {
      setDataOperationStatus({
        message: lang === 'zh' ? '迁移失败：' + (e as Error).message : 'Migration failed: ' + (e as Error).message,
        type: 'error'
      })
    } finally {
      dataOperationInFlightRef.current = false
      setMigrating(false)
    }
  }

  const handleSave = async () => {
    if (settingsSaveInFlightRef.current || tokendanceOAuthLoading) return
    if (!requireAccountForApi()) return
    setApiActionStatus(null)
    const trimmedApiKey = settings.apiKey.trim()
    const usesServerManagedKey = trimmedApiKey === SERVER_MANAGED_API_KEY
    if (!trimmedApiKey) {
      const message = settings.language === 'zh'
        ? `保存失败：请先填写 ${activeProvider === 'tokendance' ? 'TokenDance' : 'DeepSeek'} API Key。`
        : `Save failed: enter your ${activeProvider === 'tokendance' ? 'TokenDance' : 'DeepSeek'} API key first.`
      setApiKeyConsentError(message)
      setSaved(false)
      requestAnimationFrame(() => {
        apiKeyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        apiKeyInputRef.current?.focus()
      })
      return
    }

    const apiKeyValidation = usesServerManagedKey ? { valid: true } : validateApiKey(trimmedApiKey)
    if (!apiKeyValidation.valid) {
      const message = settings.language === 'zh'
        ? 'API Key 格式不正确，请检查是否复制完整。'
        : 'The API key format is invalid. Check that it was copied completely.'
      setApiKeyConsentError(message)
      setSaved(false)
      requestAnimationFrame(() => {
        apiKeyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        apiKeyInputRef.current?.focus()
      })
      return
    }
    if (!settings.aiDataConsent) {
      const message = settings.language === 'zh'
        ? '保存 API Key 前，请先确认 AI 数据传输同意。'
        : 'Confirm AI data transfer consent before saving an API key.'
      setApiKeyConsentError(message)
      setSaved(false)
      requestAnimationFrame(() => {
        aiConsentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        aiConsentRef.current?.focus()
      })
      return
    }

    settingsSaveInFlightRef.current = true
    setSaving(true)
    const settingsToSave = { ...settings, apiKey: trimmedApiKey }
    try {
      if (!usesServerManagedKey || activeProvider === 'tokendance') {
        await validateDeepSeekApiKey(trimmedApiKey, undefined, activeProvider)
      }
    } catch (error) {
      const invalidKey = error instanceof Error && error.message === DEEPSEEK_API_KEY_INVALID
      const sunset = error instanceof Error && error.message === DEEPSEEK_OFFICIAL_CHANNEL_SUNSET
      const cancelled = error instanceof Error && error.message === AI_REQUEST_CANCELLED
      const busy = error instanceof Error && error.message === AI_TASK_BUSY
      const message = settings.language === 'zh'
        ? (cancelled
            ? '已取消 API Key 验证，设置未保存。'
            : busy
            ? '已有 AI 任务正在运行，请等待完成或先取消当前任务。'
            : sunset
            ? deepSeekSunsetMessage('zh')
            : invalidKey
            ? 'API Key 无效，请检查是否复制正确或已被停用。'
            : '暂时无法验证 API Key，请检查网络后重试。')
        : (cancelled
            ? 'API key validation was cancelled. Settings were not saved.'
            : busy
            ? 'Another AI task is running. Wait for it to finish or cancel it first.'
            : sunset
            ? deepSeekSunsetMessage('en')
            : invalidKey
            ? 'The API key is invalid. Check that it was copied correctly and is still active.'
            : 'The API key could not be verified. Check your network and try again.')
      logger.warn(sunset ? 'Official DeepSeek channel has ended.' : invalidKey ? 'AI provider rejected the API key.' : 'AI provider API key verification failed.')
      setApiKeyConsentError(message)
      setSaved(false)
      requestAnimationFrame(() => {
        apiKeyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        apiKeyInputRef.current?.focus()
      })
      settingsSaveInFlightRef.current = false
      setSaving(false)
      return
    }

    try {
      const settingsToPersist = activeProvider === 'tokendance'
        ? { ...settingsToSave, apiKey: '' }
        : settingsToSave

      // TokenDance keys are kept server-side. Save the encrypted key first, then
      // persist the lightweight settings snapshot once with the runtime marker.
      if (!usesServerManagedKey) {
        await saveAccountApiKey(trimmedApiKey, activeProvider)
      }
      const runtimeSettings = hasSignedInAccount
        ? { ...settingsToPersist, apiKey: SERVER_MANAGED_API_KEY }
        : settingsToPersist
      saveSettings(runtimeSettings)
      await flushSettingsWrites()
      setSettings(runtimeSettings)
      onSettingsChange(runtimeSettings)
      setApiKeyConsentError(null)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (error) {
      logger.error('Settings save failed:', error)
      const restored = await reloadSettingsFromPersistence().catch(() => getSettings())
      setSettings(restored)
      onSettingsChange(restored)
      setSaved(false)
      setApiKeyConsentError(
        restored.language === 'zh'
          ? '保存失败，设置已恢复到上次保存状态。'
          : 'Save failed. Settings were restored to the last saved state.'
      )
    } finally {
      settingsSaveInFlightRef.current = false
      setSaving(false)
    }
  }

  const handleTokendanceAuthorize = async () => {
    if (!tokendanceEnabled) {
      setApiKeyConsentError(tokenDanceUnavailableMessage(settings.language))
      return
    }
    if (!requireAccountForApi()) return
    try {
      setTokendanceOAuthNotice(null)
      setApiKeyConsentError(null)
      setTokendanceOAuthLoading(true)
      window.location.href = await createTokendanceAuthorizationUrl()
    } catch (error) {
      setTokendanceOAuthLoading(false)
      setApiKeyConsentError(error instanceof Error ? error.message : 'TokenDance AI key authorization failed.')
    }
  }

  const handleTokendanceBalance = async () => {
    if (!tokendanceEnabled) {
      setApiKeyConsentError(tokenDanceUnavailableMessage(settings.language))
      return
    }
    if (!requireAccountForApi()) return
    if (!settings.apiKey) return
    setLoadingTokendanceBalance(true)
    try {
      setTokendanceBalance(await fetchTokendanceBalance(settings.apiKey))
    } catch (error) {
      setApiKeyConsentError(error instanceof Error ? error.message : 'Unable to load TokenDance balance.')
    } finally {
      setLoadingTokendanceBalance(false)
    }
  }

  const handleTokendanceTopUp = async () => {
    if (!tokendanceEnabled) {
      setApiKeyConsentError(tokenDanceUnavailableMessage(settings.language))
      return
    }
    if (!requireAccountForApi()) return
    const amount = Number.parseInt(tokendanceAmount, 10)
    if (!settings.apiKey || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
      setApiKeyConsentError(lang === 'zh' ? '充值金额须为 1 至 100000 元的整数。' : 'Top-up amount must be an integer from 1 to 100000.')
      return
    }
    try {
      setCreatingTokendancePayment(true)
      setApiKeyConsentError(null)
      const session = await createTokendancePaymentSession(settings.apiKey, amount)
      if (!isMountedRef.current) return
      setTokendancePayment(session)
      if (paymentPollTimerRef.current !== null) {
        window.clearTimeout(paymentPollTimerRef.current)
        paymentPollTimerRef.current = null
      }
      const startedAt = Date.now()
      const poll = async () => {
        paymentPollTimerRef.current = null
        if (!isMountedRef.current || !session || Date.now() - startedAt > 10 * 60 * 1000) return
        try {
          const current = await getTokendancePaymentSession(settings.apiKey, session.status_url)
          if (!isMountedRef.current) return
          setTokendancePayment(current)
          if (current.status === 'paid') await handleTokendanceBalance()
          else if (current.status === 'pending' && isMountedRef.current) {
            paymentPollTimerRef.current = window.setTimeout(poll, 3000)
          }
        } catch (error) {
          if (isMountedRef.current) {
            setApiKeyConsentError(error instanceof Error ? error.message : 'Unable to check payment status.')
          }
        }
      }
      if (session.status === 'pending') {
        paymentPollTimerRef.current = window.setTimeout(poll, 3000)
      }
    } catch (error) {
      setApiKeyConsentError(error instanceof Error ? error.message : 'Unable to create payment session.')
    } finally {
      setCreatingTokendancePayment(false)
    }
  }

  const updateSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    const newSettings = { ...settings, [key]: value }
    setSettings(newSettings)
    if (key === 'apiKey' || key === 'aiDataConsent') {
      setApiKeyConsentError(null)
      setApiActionStatus(null)
      setTokendanceOAuthNotice(null)
      setSaved(false)
    }
    if (key === 'theme') {
      document.documentElement.setAttribute('data-theme', value as string)
    }
  }

  const persistQuickSetting = async <K extends 'language' | 'theme'>(key: K, value: AppSettings[K]) => {
    if (settingsSaveInFlightRef.current) return

    settingsSaveInFlightRef.current = true
    setSavingQuickSetting(true)
    setQuickSettingError(null)
    setSettings(current => ({ ...current, [key]: value }))
    if (key === 'theme') document.documentElement.setAttribute('data-theme', value as string)

    try {
      const persistedSettings = saveSetting(key, value)
      await flushSettingsWrites()
      onSettingsChange(persistedSettings)
    } catch (error) {
      logger.error(`Failed to persist ${key}:`, error)
      const restored = await reloadSettingsFromPersistence().catch(() => getSettings())
      setSettings(current => ({ ...current, [key]: restored[key] }))
      onSettingsChange(restored)
      if (key === 'theme') document.documentElement.setAttribute('data-theme', restored.theme)
      setQuickSettingError(
        settings.language === 'zh'
          ? '切换保存失败，已恢复原设置。'
          : 'The change could not be saved and was reverted.'
      )
    } finally {
      settingsSaveInFlightRef.current = false
      setSavingQuickSetting(false)
    }
  }

  const handleLanguageChange = async (newLang: Language) => {
    if (settingsSaveInFlightRef.current) return

    settingsSaveInFlightRef.current = true
    setSavingQuickSetting(true)
    setQuickSettingError(null)
    const localizedDraftQuotes = localizePresetQuotes(settings.quotes, newLang)
    setSettings(current => ({ ...current, language: newLang, quotes: localizedDraftQuotes }))

    try {
      const persisted = getSettings()
      const persistedSettings = {
        ...persisted,
        language: newLang,
        quotes: localizePresetQuotes(persisted.quotes, newLang)
      }
      saveSettings(persistedSettings)
      await flushSettingsWrites()
      onSettingsChange(persistedSettings)
    } catch (error) {
      logger.error('Failed to persist language:', error)
      const restored = await reloadSettingsFromPersistence().catch(() => getSettings())
      setSettings(current => ({ ...current, language: restored.language, quotes: restored.quotes }))
      onSettingsChange(restored)
      setQuickSettingError(
        settings.language === 'zh'
          ? '语言切换保存失败，已恢复原设置。'
          : 'The language change could not be saved and was reverted.'
      )
    } finally {
      settingsSaveInFlightRef.current = false
      setSavingQuickSetting(false)
    }
  }

  const persistAiPrivacySettings = async (
    updates: Partial<Pick<AppSettings, 'apiKey' | 'aiDataConsent' | 'hideApiKeyAlert'>>,
    successMessage: string
  ): Promise<boolean> => {
    if (settingsSaveInFlightRef.current) return false
    if (!requireAccountForApi()) return false

    settingsSaveInFlightRef.current = true
    setUpdatingAiPrivacy(true)
    setSaved(false)
    setApiActionStatus(null)
    setApiKeyConsentError(null)

    try {
      const persistedSettings = { ...getSettings(), ...updates }
      saveSettings(persistedSettings)
      await flushSettingsWrites()
      setSettings(current => ({ ...current, ...updates }))
      onSettingsChange(persistedSettings)
      setApiActionStatus(successMessage)
      return true
    } catch (error) {
      logger.error('Failed to update AI privacy settings:', error)
      const restored = await reloadSettingsFromPersistence().catch(() => getSettings())
      setSettings(current => ({
        ...current,
        apiKey: restored.apiKey,
        aiDataConsent: restored.aiDataConsent,
        hideApiKeyAlert: restored.hideApiKeyAlert
      }))
      onSettingsChange(restored)
      setApiKeyConsentError(
        settings.language === 'zh'
          ? '操作保存失败，已恢复到上次保存状态。'
          : 'The change could not be saved and was reverted.'
      )
      return false
    } finally {
      settingsSaveInFlightRef.current = false
      setUpdatingAiPrivacy(false)
    }
  }

  const handleThemeModeChange = async (mode: 'light' | 'dark' | 'system') => {
    setThemeMode(mode)
    try {
      const existing = JSON.parse(localStorage.getItem(WORKSPACE_APPEARANCE_KEY) ?? '{}')
      const base = existing && typeof existing === 'object' ? existing : {}
      if (mode === 'system') {
        localStorage.setItem(WORKSPACE_APPEARANCE_KEY, JSON.stringify({ ...base, followSystem: true }))
        const prefersDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
        document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : 'light')
        window.dispatchEvent(new CustomEvent('feynman-mac-appearance-sync', { detail: { followSystem: true } }))
        return
      }
      localStorage.setItem(WORKSPACE_APPEARANCE_KEY, JSON.stringify({ ...base, followSystem: false, theme: mode }))
      window.dispatchEvent(new CustomEvent('feynman-mac-appearance-sync', { detail: { followSystem: false, theme: mode } }))
    } catch {
      // Ignore storage errors and continue persisting theme setting.
    }
    if (mode === 'light' || mode === 'dark') {
      await persistQuickSetting('theme', mode)
    }
  }

  const persistQuotes = async (nextQuotes: CustomQuote[], message?: string) => {
    updateSetting('quotes', nextQuotes)
    try {
      const persisted = { ...getSettings(), quotes: nextQuotes }
      saveSettings(persisted)
      await flushSettingsWrites()
      onSettingsChange(persisted)
      if (message) setQuoteStatus(message)
    } catch (error) {
      logger.error('Failed to persist quotes:', error)
      setQuoteStatus(settings.language === 'zh' ? '金句保存失败，请重试。' : 'Failed to save quotes. Please try again.')
    }
  }

  const addQuote = () => {
    if (!newQuoteText.trim()) return
    const newQuote: CustomQuote = {
      text: newQuoteText.trim(),
      author: newQuoteAuthor.trim() || (settings.language === 'zh' ? '自定义' : 'Custom'),
      isPreset: false
    }
    setNewQuoteText('')
    setNewQuoteAuthor('')
    void persistQuotes(
      [newQuote, ...settings.quotes],
      settings.language === 'zh' ? '金句已添加并自动保存。' : 'Quote added and saved.'
    )
  }

  const removeQuote = (index: number) => {
    setQuoteStatus(null)
    const updated = settings.quotes.filter((_, i) => i !== index)
    void persistQuotes(updated)
  }

  const startEdit = (index: number) => {
    const quote = settings.quotes[index]
    setEditingIndex(index)
    setEditText(quote.text)
    setEditAuthor(quote.author)
  }

  const saveEdit = () => {
    if (editingIndex === null || !editText.trim()) return
    setQuoteStatus(null)
    const updated = [...settings.quotes]
    updated[editingIndex] = {
      ...updated[editingIndex],
      text: editText.trim(),
      author: editAuthor.trim() || (settings.language === 'zh' ? '未知' : 'Unknown')
    }
    setEditingIndex(null)
    setEditText('')
    setEditAuthor('')
    void persistQuotes(updated)
  }

  const cancelEdit = () => {
    setEditingIndex(null)
    setEditText('')
    setEditAuthor('')
  }

  const resetToDefault = () => {
    const defaultQuotes = settings.language === 'zh' ? defaultQuotesZh : defaultQuotesEn
    void persistQuotes(
      [...defaultQuotes],
      settings.language === 'zh' ? '已恢复默认金句并自动保存。' : 'Default quotes restored and saved.'
    )
  }

  const recordBackupCompleted = () => {
    const backupAt = Date.now()
    try {
      localStorage.setItem(LAST_BACKUP_AT_KEY, String(backupAt))
      setLastBackupAt(backupAt)
      setPendingBackupDownload(null)
      onBackupCompleted?.()
      setDataOperationStatus({
        message: settings.language === 'zh' ? '备份已成功保存，备份时间已更新。' : 'Backup saved successfully. The backup time was updated.',
        type: 'success'
      })
    } catch (metadataError) {
      logger.error('Failed to record backup timestamp:', metadataError)
      setDataOperationStatus({
        message: settings.language === 'zh'
          ? '文件已保存，但浏览器未能记录本次备份时间。'
          : 'The file was saved, but the browser could not record the backup time.',
        type: 'error'
      })
    }
  }

  // 数据导出
  const handleExport = async () => {
    if (dataOperationInFlightRef.current) return
    dataOperationInFlightRef.current = true
    setExporting(true)
    setPendingBackupDownload(null)
    setDataOperationStatus(null)
    try {
      const result = await downloadDataBackup()
      if (result.status === 'saved') {
        recordBackupCompleted()
      } else {
        setPendingBackupDownload({ fileCount: result.fileCount, format: result.format })
      }
      try {
        setDataStats(getDataStats())
      } catch (statsError) {
        logger.error('Failed to refresh data stats after export:', statsError)
        setDataStatsError(true)
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setDataOperationStatus({
          message: settings.language === 'zh' ? '已取消导出，备份时间未更新。' : 'Export cancelled. The backup time was not updated.',
          type: 'info'
        })
        return
      }
      logger.error('Export error:', e)
      setDataOperationStatus({
        message: settings.language === 'zh' ? '导出失败，备份时间未更新，请重试。' : 'Export failed. The backup time was not updated. Try again.',
        type: 'error'
      })
    } finally {
      dataOperationInFlightRef.current = false
      setExporting(false)
    }
  }

  // 数据导入 - 选择文件
  const handleImportFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const readToken = ++importReadTokenRef.current

    setImportFiles(files)
    setImportError(null)
    setImportPreview(null)
    setReadingImport(true)

    const result = await previewImportBackupFiles(files)
    if (readToken !== importReadTokenRef.current) return

    if (result.valid && result.data) {
      setImportPreview(result.data)
    } else {
      setImportError(result.error || (settings.language === 'zh' ? '文件格式错误' : 'Invalid backup format'))
    }
    setReadingImport(false)
  }

  // 数据导入 - 确认导入
  const handleConfirmImport = async () => {
    if (dataOperationInFlightRef.current) return
    if (!importPreview) return
    if (!importOptions.importSettings && !importOptions.importBooks) {
      setImportError(settings.language === 'zh' ? '请至少选择一项要导入的内容' : 'Select at least one item to import')
      return
    }

    dataOperationInFlightRef.current = true
    const previousSettings = getSettings()
    const previousBooks = getBooks()
    const previousAIUsageRecords = getAIUsageRecords()
    const previousBookLists = getBookLists()
    const previousBookRelations = getBookRelations()
    setImporting(true)
    try {
      await flushPendingStoreWrites()
      applyImportData(importPreview, importOptions)
      await flushPendingStoreWrites()

      // 重新加载设置
      const reloaded = getSettings()
      setSettings(reloaded)
      onSettingsChange(reloaded)

      // 更新数据统计
      setDataStats(getDataStats())

      // 关闭模态框
      setShowImportModal(false)
      setImportPreview(null)
      setImportFiles([])
      setImportError(null)
      setDataOperationStatus({
        message: reloaded.language === 'zh' ? '数据导入成功。' : 'Data imported successfully.',
        type: 'success'
      })
    } catch (e) {
      logger.error('Import error:', e)
      let rollbackSucceeded = false
      try {
        saveSettings(previousSettings)
        saveBooks(previousBooks)
        replaceAIUsageRecords(previousAIUsageRecords)
        replaceBookOrganization(previousBookLists, previousBookRelations)
        await flushPendingStoreWrites()
        rollbackSucceeded = true
      } catch (rollbackError) {
        logger.error('Import rollback failed:', rollbackError)
      }
      const [restoredSettings] = await Promise.all([
        reloadSettingsFromPersistence().catch(() => previousSettings),
        reloadBooksFromPersistence().catch(() => previousBooks),
        reloadBookOrganizationFromPersistence().catch(() => ({ lists: previousBookLists, relations: previousBookRelations }))
      ])
      setSettings(restoredSettings)
      onSettingsChange(restoredSettings)
      try {
        setDataStats(getDataStats())
        setDataStatsError(false)
      } catch (statsError) {
        logger.error('Failed to refresh data stats after import rollback:', statsError)
        setDataStatsError(true)
      }
      setImportError(rollbackSucceeded
        ? (settings.language === 'zh' ? '导入失败，已恢复导入前的数据。' : 'Import failed. The previous data was restored.')
        : (settings.language === 'zh' ? '导入失败且自动恢复未完成，请刷新页面并检查现有数据。' : 'Import failed and automatic recovery did not finish. Refresh and check the current data.'))
    } finally {
      dataOperationInFlightRef.current = false
      setImporting(false)
    }
  }

  // 清除所有数据
  const handleClearData = async () => {
    if (dataOperationInFlightRef.current) return
    dataOperationInFlightRef.current = true
    const confirmed = await showAppConfirm({
      title: settings.language === 'zh' ? '确认清空全部数据' : 'Confirm data deletion',
      message: settings.language === 'zh'
        ? '此操作不可撤销，平台也无法恢复。强烈建议先取消并导出备份。'
        : 'This cannot be undone or recovered by the platform. We strongly recommend cancelling and exporting a backup first.',
      confirmText: settings.language === 'zh' ? '确认清空' : 'Clear data',
      cancelText: settings.language === 'zh' ? '取消' : 'Cancel',
      tone: 'danger'
    })
    if (!confirmed) {
      dataOperationInFlightRef.current = false
      return
    }

    setClearingData(true)
    setDataOperationStatus(null)
    try {
      try {
        await flushPendingStoreWrites()
        try {
          const { deleteDatabase } = await import('@/lib/indexedDB')
          await deleteDatabase()
          resetStoreCache()
          localStorage.clear()
          sessionStorage.clear()
          setDataOperationStatus({
            message: settings.language === 'zh' ? '数据已清除，页面即将刷新。' : 'Data cleared. The page will refresh shortly.',
            type: 'success'
          })
          setTimeout(() => window.location.reload(), 800)
        } catch (error) {
          logger.error('Failed to clear application data:', error)
          setDataOperationStatus({
            message: settings.language === 'zh' ? '清除数据失败，请关闭其他页面后重试。' : 'Failed to clear data. Close other tabs and try again.',
            type: 'error'
          })
        }
      } catch (pendingWriteError) {
        logger.error('Pending writes failed before clearing data:', pendingWriteError)
        setDataOperationStatus({
          message: settings.language === 'zh'
            ? '检测到尚未成功保存的数据，已取消清除，请刷新后重试。'
            : 'Some data has not been saved successfully. Clearing was cancelled; refresh and try again.',
          type: 'error'
        })
      }
    } finally {
      dataOperationInFlightRef.current = false
      setClearingData(false)
    }
  }

  const closeDataManagement = () => {
    if (dataOperationInFlightRef.current) return
    setShowDataManagement(false)
    setPendingBackupDownload(null)
    setDataOperationStatus(null)
  }

  const closeImportModal = () => {
    if (dataOperationInFlightRef.current) return
    importReadTokenRef.current += 1
    setShowImportModal(false)
    setImportPreview(null)
    setImportError(null)
    setImportFiles([])
    setReadingImport(false)
  }

  const openConsentPolicy = () => {
    setApiKeyConsentError(null)
    setApiActionStatus(null)
    setShowConsentPolicy(true)
  }

  const closeConsentPolicy = () => {
    if (!updatingAiPrivacy) setShowConsentPolicy(false)
  }

  const handleConsentChange = (checked: boolean) => {
    if (!requireAccountForApi()) return
    if (!checked) {
      void persistAiPrivacySettings(
        { aiDataConsent: false },
        settings.language === 'zh'
          ? 'AI 数据传输同意已撤回，后续 AI 功能已停用。'
          : 'AI data transfer consent was withdrawn. AI features are now disabled.'
      )
      return
    }

    if (!settings.aiDataConsent) openConsentPolicy()
  }

  const acceptConsentPolicy = async () => {
    if (updatingAiPrivacy) return
    if (tokendanceOAuthLoading) {
      setSettings(current => ({ ...current, aiDataConsent: true }))
      setSaved(false)
      setApiActionStatus(settings.language === 'zh'
        ? '已确认数据传输，正在接收 TokenDance 授权。'
        : 'Data transfer confirmed. Receiving TokenDance authorization.')
      setShowConsentPolicy(false)
      return
    }

    const ok = await persistAiPrivacySettings(
      { aiDataConsent: true },
      !settings.apiKey.trim() && activeProvider === 'tokendance'
        ? (settings.language === 'zh' ? '已保存数据传输同意，还需完成 TokenDance AI Key 授权。' : 'Data transfer consent saved. TokenDance AI key authorization is still required.')
        : (settings.language === 'zh' ? '已保存数据传输同意，请点击“验证并启用 AI”完成配置。' : 'Data transfer consent saved. Select Verify and enable AI to complete setup.')
    )
    if (ok) {
      setShowConsentPolicy(false)
    }
  }

  const handleDeleteApiKey = async () => {
    if (confirmingApiKeyDeletion || updatingAiPrivacy || saving) return
    if (!requireAccountForApi()) return
    setConfirmingApiKeyDeletion(true)
    try {
      const confirmed = await showAppConfirm({
        title: settings.language === 'zh' ? '确认删除 API Key' : 'Confirm API key deletion',
        message: settings.language === 'zh'
          ? '删除后 AI 功能将停用，并同步撤回 AI 数据传输同意。'
          : 'AI features will be disabled and AI data transfer consent will also be withdrawn.',
        confirmText: settings.language === 'zh' ? '确认删除' : 'Delete',
        cancelText: settings.language === 'zh' ? '取消' : 'Cancel',
        tone: 'danger'
      })
      if (!confirmed) return

      setShowKey(false)
      await deleteAccountApiKey(activeProvider)
      await persistAiPrivacySettings(
        { apiKey: '', aiDataConsent: false, hideApiKeyAlert: false },
        settings.language === 'zh'
          ? 'API Key 已删除，AI 数据传输同意已同步撤回。'
          : 'The API key was deleted and AI data transfer consent was withdrawn.'
      )
    } catch (error) {
      setApiKeyConsentError(error instanceof Error
        ? error.message
        : (settings.language === 'zh' ? 'API Key 删除失败，请稍后重试。' : 'API key deletion failed. Try again later.'))
    } finally {
      setConfirmingApiKeyDeletion(false)
    }
  }

  const lang = settings.language
  const tokenDanceOnly = tokendanceEnabled && !deepSeekOfficialEnabled
  const availableProviders = [
    ...(tokendanceEnabled ? ['tokendance' as const] : []),
    ...(deepSeekOfficialEnabled ? ['deepseek' as const] : [])
  ]
  const activeProvider = tokenDanceOnly
    ? 'tokendance'
    : (availableProviders.includes(settings.aiProvider as 'tokendance' | 'deepseek')
      ? settings.aiProvider as 'tokendance' | 'deepseek'
      : deepSeekOfficialEnabled ? 'deepseek' : 'tokendance')
  const persistedSettings = getSettings()
  const hasSavedApiKey = hasSignedInAccount && persistedSettings.apiKey.trim().length > 0
  const aiConfigurationComplete = hasSignedInAccount && isAIConfigurationComplete(persistedSettings)
  const consentPolicy = privacyPolicyContent[lang]
  const presetCount = settings.quotes.filter(q => q.isPreset).length
  const customCount = settings.quotes.filter(q => !q.isPreset).length

  return (
    <div className={styles.settingsPage}>
      <h1 className={`${styles.pageTitle} mb-6`}>{t(lang, 'settings.title')}</h1>

      {onOpenMigrationNotice && !localOnlyMode && (
        <button
          type="button"
          onClick={onOpenMigrationNotice}
          className={`mac-surface ${styles.rowAction} mb-4 flex min-h-11 w-full items-start gap-3 p-3 text-left text-sm`}
        >
          <Megaphone size={18} className="mt-0.5 shrink-0 text-[var(--text-primary)]" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block font-semibold">{lang === 'zh' ? '查看账号与 AI 更新说明' : 'View account and AI update'}</span>
            <span className="mt-0.5 block text-xs leading-5 text-[var(--text-secondary)]">
              {lang === 'zh' ? `${watchaOAuthEnabled ? '了解【观猹】登录、' : ''}个人阅读记录管理、TokenDance AI 配置和本机历史记录导入。` : `Review ${watchaOAuthEnabled ? 'Watcha sign-in, ' : ''}personal reading records, TokenDance AI setup, and importing legacy local records.`}
            </span>
          </span>
          <ExternalLink size={16} className="ml-auto mt-0.5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        </button>
      )}

      {quickSettingError && (
        <div role="alert" className="mb-4 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]">
          {quickSettingError}
        </div>
      )}
      {tokendanceOAuthNotice && (
        <div role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3 text-sm text-[var(--status-warning-fg)]">
          <CircleX size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{tokendanceOAuthNotice}</span>
        </div>
      )}

      <div className={styles.settingsGroups}>
        <section aria-labelledby="settings-appearance">
          <h2 id="settings-appearance" className={styles.sectionTitle}>{lang === 'zh' ? '外观' : 'Appearance'}</h2>
          <div className={`mac-surface ${styles.preferenceRows}`}>
            {!appearanceControls && (
              <div className={styles.preferenceRow}>
                <b>{lang === 'zh' ? '外观模式' : 'Appearance'}</b>
                <div className="mac-theme-segment" role="group" aria-label={lang === 'zh' ? '外观模式' : 'Appearance mode'}>
                  <button
                    type="button"
                    className="mac-theme-segment-btn"
                    aria-pressed={themeMode === 'light'}
                    disabled={savingQuickSetting || saving || updatingAiPrivacy}
                    onClick={() => void handleThemeModeChange('light')}
                  >
                    <Sun size={14} aria-hidden="true" />
                    <span>{lang === 'zh' ? '浅色' : 'Light'}</span>
                  </button>
                  <button
                    type="button"
                    className="mac-theme-segment-btn"
                    aria-pressed={themeMode === 'dark'}
                    disabled={savingQuickSetting || saving || updatingAiPrivacy}
                    onClick={() => void handleThemeModeChange('dark')}
                  >
                    <Moon size={14} aria-hidden="true" />
                    <span>{lang === 'zh' ? '深色' : 'Dark'}</span>
                  </button>
                  <button
                    type="button"
                    className="mac-theme-segment-btn"
                    aria-pressed={themeMode === 'system'}
                    disabled={savingQuickSetting || saving || updatingAiPrivacy}
                    onClick={() => void handleThemeModeChange('system')}
                  >
                    <Monitor size={14} aria-hidden="true" />
                    <span>{lang === 'zh' ? '跟随系统' : 'System'}</span>
                  </button>
                </div>
              </div>
            )}
            <div className={styles.preferenceRow}>
              <b>{lang === 'zh' ? '界面语言' : 'Interface language'}</b>
              <button
                type="button"
                onClick={() => handleLanguageChange(lang === 'zh' ? 'en' : 'zh')}
                disabled={savingQuickSetting || saving || updatingAiPrivacy}
                className={`mac-glass ${styles.rowControl} ${styles.rowAction}`}
                aria-label={lang === 'zh' ? 'Switch to English' : '切换至中文'}
              >
                <Languages size={16} aria-hidden="true" />
                {lang === 'zh' ? '简体中文' : 'English'}
              </button>
            </div>
            {appearanceControls && <div className={styles.preferenceExtras}>{appearanceControls}</div>}
          </div>
        </section>

        <section aria-labelledby="settings-reading">
          <h2 id="settings-reading" className={styles.sectionTitle}>{lang === 'zh' ? '阅读与练习' : 'Reading and practice'}</h2>
          <div className={`mac-surface ${styles.preferenceRows}`}>
            <div className={styles.preferenceRow}>
              <label htmlFor="settings-reader-font-size" className={styles.rowLabel}>{lang === 'zh' ? '正文字号' : 'Reading font size'}</label>
              <div className={styles.rangeControl}>
                <input
                  id="settings-reader-font-size"
                  type="range"
                  min={MIN_READER_FONT_SIZE}
                  max={MAX_READER_FONT_SIZE}
                  value={readerFontSize}
                  aria-valuetext={`${readerFontSize} px`}
                  onChange={event => {
                    const size = Number(event.currentTarget.value)
                    if (storeReaderFontSize(size)) {
                      setReaderFontSize(size)
                      setQuickSettingError(null)
                    } else {
                      setQuickSettingError(lang === 'zh' ? '无法保存正文字号，请检查浏览器存储权限。' : 'Reading font size could not be saved. Check browser storage permissions.')
                    }
                  }}
                />
                <output htmlFor="settings-reader-font-size" aria-hidden="true">{readerFontSize} px</output>
              </div>
            </div>
            {!localOnlyMode ? (
              <a href="/account?tab=quotes" className={`${styles.preferenceRow} ${styles.rowAction}`}>
                <span className="inline-flex min-w-0 items-center gap-2.5">
                  <Quote size={17} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span><b>{lang === 'zh' ? '金句管理' : 'Quote manager'}</b><small>{lang === 'zh' ? '在账号中心整理个人金句' : 'Organize your quotes in Account Center'}</small></span>
                </span>
                <ArrowUpRight size={16} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
              </a>
            ) : (
              <button type="button" onClick={() => setShowQuoteManager(true)} className={`${styles.preferenceRow} ${styles.rowAction} w-full text-left`}>
                <span className="inline-flex min-w-0 items-center gap-2.5">
                  <Quote size={17} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span><b>{lang === 'zh' ? '金句管理' : 'Quote manager'}</b><small>{lang === 'zh' ? '管理本地加载金句（即时保存）' : 'Manage local loading quotes (auto-saved)'}</small></span>
                </span>
                <ArrowUpRight size={16} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
              </button>
            )}
          </div>
        </section>

        <section aria-labelledby="settings-ai">
          <h2 id="settings-ai" className={styles.sectionTitle}>{lang === 'zh' ? 'AI 配置' : 'AI configuration'}</h2>
          <div className="mac-surface p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{lang === 'zh' ? 'AI 接入渠道' : 'AI provider'}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${aiConfigurationComplete ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]' : 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'}`}>
                {aiConfigurationComplete ? <Check size={14} aria-hidden="true" /> : hasSignedInAccount ? <AlertTriangle size={14} aria-hidden="true" /> : <LogIn size={14} aria-hidden="true" />}
              {checkingAccount
                  ? (lang === 'zh' ? '正在读取账号' : 'Checking account')
                  : !hasSignedInAccount
                  ? (lang === 'zh' ? '请先登录账号' : 'Sign in first')
                  : aiConfigurationComplete
                  ? (activeProvider === 'tokendance'
                      ? (lang === 'zh' ? 'TokenDance 合作接入已连接' : 'TokenDance partner connection active')
                      : (lang === 'zh' ? 'DeepSeek 官方 API 已连接' : 'DeepSeek Official API connected'))
                  : (lang === 'zh' ? '完成 3 步后启用 AI' : 'Complete 3 steps to enable AI')}
              </span>
              {aiConfigurationComplete && (
                <button type="button" onClick={() => setShowAiConfiguration(current => !current)} className="text-sm text-[var(--accent)] hover:underline">
                  {showAiConfiguration ? (lang === 'zh' ? '收起' : 'Collapse') : (lang === 'zh' ? '管理连接' : 'Manage connection')}
                </button>
              )}
            </div>
          </div>
          {activeProvider === 'tokendance' && (
            <p className="mb-4 text-sm leading-6 text-[var(--text-secondary)]">
              {lang === 'zh'
                ? 'AI 使用你自行配置的 TokenDance API Key，调用费用由你的 TokenDance 账户承担。可先导入资料、阅读原文与整理笔记。'
                : 'AI uses your own TokenDance API key, and usage is charged to your TokenDance account. You can start by importing materials, reading sources, and organizing notes.'}
            </p>
          )}
          {checkingAccount ? (
            <div className="flex min-h-28 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/50 text-sm text-[var(--text-secondary)]" role="status">
              <RefreshCw size={16} className="mr-2 animate-spin" aria-hidden="true" />
              {lang === 'zh' ? '正在读取账号状态…' : 'Checking account status…'}
            </div>
          ) : !hasSignedInAccount ? (
            <div className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/8 p-4">
              <div className="flex items-start gap-3">
                {watchaOAuthEnabled && !localOnlyMode ? <WatchaLogo size={36} className="mt-0.5" /> : <span className="mt-0.5 rounded-full bg-[var(--accent)]/12 p-2 text-[var(--accent)]"><LogIn size={18} aria-hidden="true" /></span>}
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">{localOnlyMode ? (lang === 'zh' ? '当前使用本地数据模式' : 'Local data mode is active') : (lang === 'zh' ? watchaOAuthEnabled ? `先使用【观猹】登录，再配置${tokendanceEnabled ? ' TokenDance' : deepSeekOfficialEnabled ? ' DeepSeek 官方' : ' AI'}` : `先登录账号，再配置${tokendanceEnabled ? ' TokenDance' : deepSeekOfficialEnabled ? ' DeepSeek 官方' : ' AI'}` : watchaOAuthEnabled ? `Sign in with Watcha before configuring ${tokendanceEnabled ? 'TokenDance' : deepSeekOfficialEnabled ? 'official DeepSeek' : 'AI'}` : `Sign in before configuring ${tokendanceEnabled ? 'TokenDance' : deepSeekOfficialEnabled ? 'official DeepSeek' : 'AI'}`)}</h2>
                  <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
                    {localOnlyMode
                      ? (lang === 'zh' ? '当前使用本地模式，书籍和学习记录仅保存在此浏览器。账号登录启用后，可在账号中心导入本机历史记录。' : 'Local mode is active, so books and learning records stay in this browser. When sign-in is enabled, you can import these records in Account Center.')
                      : (lang === 'zh' ? 'API Key 必须绑定到当前账号，并由服务端加密保存。未登录时不会显示、接收或保存 API Key。' : 'The API key must be linked to the current account and encrypted by the server. Signed-out users cannot view, enter, or save an API key.')}
                  </p>
                  {!localOnlyMode && <button type="button" onClick={requireAccountForApi} className="btn-primary mt-3 inline-flex min-h-11 items-center gap-2 px-4">
                    {watchaOAuthEnabled ? <WatchaLogo size={24} /> : <LogIn size={17} aria-hidden="true" />}
                    {lang === 'zh' ? watchaOAuthEnabled ? '使用【观猹】登录' : '登录账号' : watchaOAuthEnabled ? 'Sign in with Watcha' : 'Sign in'}
                  </button>}
                </div>
              </div>
            </div>
          ) : (
            <>
          {aiConfigurationComplete && !showAiConfiguration && (
            <div className="flex flex-col gap-3 border-t border-[var(--border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                {activeProvider === 'tokendance' ? (
                  <TokenDanceLogo className="h-7 w-auto max-w-[150px] object-contain" />
                ) : (
                  <span className="font-semibold">{lang === 'zh' ? 'DeepSeek 官方 API' : 'DeepSeek Official API'}</span>
                )}
                <p className="text-sm text-[var(--text-secondary)]">
                  {lang === 'zh' ? `${activeProvider === 'tokendance' ? 'TokenDance' : 'DeepSeek 官方'} AI 已就绪，可返回书籍继续分析或使用费曼小助手。` : `${activeProvider === 'tokendance' ? 'TokenDance' : 'Official DeepSeek'} AI is ready. Return to a book or use Feynman Assistant.`}
                </p>
              </div>
              {activeProvider === 'tokendance' && (
                <a href="https://tokendance.space/models/deepseek-v4-flash-0731" target="_blank" rel="noopener noreferrer" className="brand-emphasis-coral text-xs hover:underline">
                  {lang === 'zh' ? '峰时火山方舟端口最高约省 20% · 查看实时价目' : 'Up to ~20% off the Volcengine Ark route at peak · Live pricing'}
                </a>
              )}
            </div>
          )}
          {(!aiConfigurationComplete || showAiConfiguration) && (
            <>
          {!tokendanceEnabled && (
            <div className="mb-4 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/8 p-3 text-sm text-[var(--text-primary)]" role="note">
              {tokenDanceUnavailableMessage(lang)}
            </div>
          )}
          {tokendanceEnabled && deepSeekOfficialEnabled && (
            <div className="mb-4 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3 text-sm text-[var(--status-warning-fg)]" role="note">
              {lang === 'zh' ? '备案完成后将恢复 TokenDance 配置，并逐步切换为 TokenDance AI 渠道。现有设置会保留，切换时会提示你完成迁移。' : 'TokenDance configuration will return after filing and become the supported AI channel. Existing settings are preserved and migration guidance will appear during the switch.'}
            </div>
          )}
          {!deepSeekOfficialEnabled && (
            <div className="mb-4 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]" role="alert">
              {deepSeekSunsetMessage(lang)}
            </div>
          )}
          {availableProviders.length > 0 ? (
          <div className={`mb-4 grid gap-2 ${availableProviders.length === 1 ? '' : 'sm:grid-cols-2'}`} role="radiogroup" aria-label={lang === 'zh' ? 'AI 接入渠道' : 'AI provider'}>
            {availableProviders.map(provider => (
              <button
                key={provider}
                type="button"
                role="radio"
                aria-checked={activeProvider === provider}
                onClick={() => updateSetting('aiProvider', provider)}
                className={`rounded-lg border p-3 text-left transition ${activeProvider === provider ? 'border-[var(--accent)] bg-[var(--accent)]/10' : 'border-[var(--border)] hover:bg-[var(--bg-secondary)]'}`}
              >
                {provider === 'tokendance' && <TokenDanceLogo className="mb-2 h-7 w-auto max-w-[150px] object-contain object-left" />}
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {provider === 'tokendance' ? 'TokenDance / TokenPay' : (lang === 'zh' ? 'DeepSeek 官方 API' : 'DeepSeek Official API')}
                </span>
                <span className="mt-1 block text-xs text-[var(--text-secondary)]">{provider === 'tokendance' ? (lang === 'zh' ? 'AI Key 快速授权、余额查询、充值与智能路由。' : 'Fast AI key authorization, balance checks, top-ups, and smart routing.') : (lang === 'zh' ? '使用 DeepSeek 官方控制台与账单管理。' : 'Use the official DeepSeek console and billing.')}</span>
              </button>
            ))}
          </div>
          ) : (
            <div className="mb-4 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]" role="alert">
              {lang === 'zh' ? '当前部署暂未开放 AI 配置渠道，请稍后再试。' : 'No AI configuration channel is enabled for this deployment.'}
            </div>
          )}
          {activeProvider === 'tokendance' && (
            <div className="brand-offer mb-4 rounded-lg p-4" role="note">
              <div className="flex flex-wrap items-start gap-2">
                <span className="brand-offer-badge shrink-0">
                  {lang === 'zh' ? '限时优惠' : 'Limited-time savings'}
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="brand-emphasis-coral text-base">
                    {lang === 'zh' ? 'DeepSeek V4 Flash（v4flash0731）峰时路由到火山方舟端口，最高约省 20%' : 'Up to about 20% off DeepSeek V4 Flash (v4flash0731) when peak-hour traffic uses the Volcengine Ark route'}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                    {lang === 'zh'
                      ? 'TokenDance 当前为 DeepSeek V4 Flash 峰时火山方舟端口提供限时优惠，并支持智能路由与路由偏好设置。适用线路、价格、时段和活动期限以官方实时价目与通知为准。'
                      : 'TokenDance currently provides limited-time savings for the DeepSeek V4 Flash Volcengine Ark route at peak hours, with smart routing and route preference controls. Eligible routes, pricing, periods, and offer dates follow TokenDance official live pricing and notices.'}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-xs">
                    <a href="https://tokendance.space/models/deepseek-v4-flash-0731" target="_blank" rel="noopener noreferrer" className="tokendance-link inline-flex min-h-11 items-center rounded-md px-1 hover:underline">
                      {lang === 'zh' ? '查看 V4 Flash 实时价目' : 'View live V4 Flash pricing'}
                    </a>
                    <a href="https://tokendance.space" target="_blank" rel="noopener noreferrer" className="tokendance-link inline-flex min-h-11 items-center rounded-md px-1 hover:underline">
                      {lang === 'zh' ? '前往 TokenDance 设置路由偏好' : 'Set route preferences in TokenDance'}
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}
          {!aiConfigurationComplete && activeProvider === 'tokendance' && (
            <ol className="mb-4 grid gap-2 text-sm sm:grid-cols-3" aria-label={lang === 'zh' ? 'TokenDance 配置步骤' : 'TokenDance setup steps'}>
              {[
                { done: settings.apiKey.trim().length > 0, zh: '授权或填写 Key', en: 'Authorize or add key' },
                { done: settings.aiDataConsent === true, zh: '确认数据传输', en: 'Confirm data transfer' },
                { done: aiConfigurationComplete, zh: '验证并启用 AI', en: 'Verify and enable AI' }
              ].map((step, index) => (
                <li key={step.en} className="flex items-center gap-2 rounded-lg bg-[var(--bg-secondary)] px-3 py-2">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${step.done ? 'bg-emerald-600 text-white' : 'border border-[var(--border)]'}`}>
                    {step.done ? <Check size={14} aria-hidden="true" /> : index + 1}
                  </span>
                  <span>{lang === 'zh' ? step.zh : step.en}</span>
                </li>
              ))}
            </ol>
          )}
          {activeProvider === 'tokendance' && (
            <div className="tokendance-panel mb-4 rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{lang === 'zh' ? 'TokenDance 快速授权（AI Key）' : 'TokenDance fast authorization (AI key)'}</p>
                  <p className="text-xs text-[var(--text-secondary)]">{lang === 'zh' ? `当前${watchaOAuthEnabled ? '观猹' : ''}账号已登录；在 TokenDance 确认后会自动返回，并将 AI Key 加密保存到当前账号，无需复制 Key。` : `The current${watchaOAuthEnabled ? ' Watcha' : ''} account is signed in. Confirm in TokenDance to return automatically and save the AI key encrypted to this account without copying it.`}</p>
                </div>
                <button type="button" onClick={() => void handleTokendanceAuthorize()} disabled={tokendanceOAuthLoading || updatingAiPrivacy || saving} className="btn-primary inline-flex items-center gap-1.5">
                  {tokendanceOAuthLoading ? <RefreshCw size={15} className="animate-spin" aria-hidden="true" /> : <ExternalLink size={15} aria-hidden="true" />}
                  {tokendanceOAuthLoading ? (lang === 'zh' ? '正在连接 TokenDance...' : 'Connecting to TokenDance...') : (lang === 'zh' ? '授权 TokenDance' : 'Authorize TokenDance')}
                </button>
              </div>
            </div>
          )}
          <label className="block text-sm font-medium mb-2">{activeProvider === 'tokendance' ? 'TokenDance API Key' : t(lang, 'settings.apiKey')}</label>
          <div className="relative mb-2">
            <input
              ref={apiKeyInputRef}
              type={showKey && settings.apiKey.trim() !== SERVER_MANAGED_API_KEY ? 'text' : 'password'}
              value={settings.apiKey}
              onChange={(e) => {
                if (e.target.value.trim() === SERVER_MANAGED_API_KEY) setShowKey(false)
                updateSetting('apiKey', e.target.value)
              }}
              disabled={updatingAiPrivacy || tokendanceOAuthLoading || saving}
              placeholder={activeProvider === 'tokendance' ? 'TokenDance API Key' : t(lang, 'settings.apiKeyPlaceholder')}
              aria-describedby={apiKeyConsentError ? 'api-key-consent-error' : undefined}
              className="input-field pr-24"
            />
            {settings.apiKey.trim() !== SERVER_MANAGED_API_KEY && (
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)]"
                aria-label={showKey ? (lang === 'zh' ? '隐藏 API Key' : 'Hide API key') : (lang === 'zh' ? '显示 API Key' : 'Show API key')}
              >
                {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            )}
          </div>
          <p className="mb-2 text-xs text-[var(--text-secondary)]">
            {settings.apiKey.trim() === SERVER_MANAGED_API_KEY
              ? (lang === 'zh' ? '当前 API Key 已由服务端加密托管，不支持明文查看；如需更换请直接粘贴新 Key。' : 'Your API key is encrypted on the server and cannot be displayed in plaintext; paste a new key to replace it.')
              : t(lang, 'settings.apiKeyHelp')}
          </p>
          <div className="mt-3 flex items-start gap-3 text-sm text-[var(--text-secondary)]">
            <button
              ref={aiConsentRef}
              type="button"
              role="switch"
              aria-checked={settings.aiDataConsent ?? false}
              aria-labelledby="ai-data-consent-label"
              onClick={() => handleConsentChange(!(settings.aiDataConsent ?? false))}
              disabled={updatingAiPrivacy || saving}
              className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                settings.aiDataConsent
                  ? 'border-[var(--accent)] bg-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--bg-secondary)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  settings.aiDataConsent ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
            <span
              id="ai-data-consent-label"
              onClick={() => { if (!updatingAiPrivacy && !saving) handleConsentChange(!(settings.aiDataConsent ?? false)) }}
              className="cursor-pointer"
            >
              {lang === 'zh'
                ? '我理解使用 AI 功能会将完成当前任务所需的相关学习内容发送至所选大模型服务，并同意进行该传输。'
                : 'I understand that AI features send the learning content needed for the current task to the selected large-language model service, and I consent to that transfer.'}
            </span>
          </div>
          {apiKeyConsentError && !showConsentPolicy && (
            <p id="api-key-consent-error" role="alert" className="mt-3 text-sm text-[var(--status-danger-fg)]">
              {apiKeyConsentError}
            </p>
          )}
          {apiActionStatus && (
            <p role="status" className="mt-3 flex items-center gap-1.5 text-sm text-[var(--status-success-fg)]">
              <Check size={16} aria-hidden="true" />
              {apiActionStatus}
            </p>
          )}
          {saved && (
            <p role="status" className="mt-3 flex items-center gap-1.5 text-sm text-[var(--status-success-fg)]">
              <Check size={16} aria-hidden="true" />
              {lang === 'zh' ? 'API Key 验证并保存成功。' : 'API key verified and saved.'}
            </p>
          )}
          {(!aiConfigurationComplete || settings.apiKey.trim() !== persistedSettings.apiKey.trim()) && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || updatingAiPrivacy || tokendanceOAuthLoading}
              className="btn-primary mt-4 w-full py-3"
            >
              {saving ? <RefreshCw size={17} className="animate-spin" aria-hidden="true" /> : <Check size={17} aria-hidden="true" />}
              {saving
                ? (lang === 'zh' ? '正在验证...' : 'Verifying...')
                : (lang === 'zh' ? '验证并启用 AI' : 'Verify and enable AI')}
            </button>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <a
              href={activeProvider === 'tokendance' ? 'https://tokendance.space/docs/api-key-oauth' : 'https://platform.deepseek.com/api_keys'}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex min-h-11 items-center gap-1 rounded-md text-sm ${activeProvider === 'tokendance' ? 'tokendance-link hover:underline' : 'text-[var(--accent)] hover:bg-[var(--bg-secondary)]'}`}
            >
              {activeProvider === 'tokendance' ? (lang === 'zh' ? '查看 TokenDance AI Key 授权文档' : 'View TokenDance AI key authorization docs') : t(lang, 'settings.getApiKey')}
              <ArrowUpRight size={15} className="shrink-0" aria-hidden="true" />
            </a>
            {hasSavedApiKey && (
              <button
                type="button"
                onClick={handleDeleteApiKey}
                disabled={confirmingApiKeyDeletion || updatingAiPrivacy || saving}
                className="inline-flex items-center gap-1.5 text-sm text-[var(--status-danger-fg)] hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 size={15} aria-hidden="true" />
                {lang === 'zh' ? '删除 API Key' : 'Delete API key'}
              </button>
            )}
          </div>
          {activeProvider === 'tokendance' && aiConfigurationComplete && (
            <div className="mt-4 border-t border-[var(--border)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2"><Wallet size={17} className="text-[var(--text-primary)]" aria-hidden="true" /><span className="font-medium">{lang === 'zh' ? 'TokenDance 账户' : 'TokenDance account'}</span></div>
                <button type="button" onClick={() => void handleTokendanceBalance()} disabled={loadingTokendanceBalance} className="btn-secondary inline-flex items-center gap-1.5 text-sm"><RefreshCw size={14} className={loadingTokendanceBalance ? 'animate-spin' : ''} aria-hidden="true" />{lang === 'zh' ? '刷新余额' : 'Refresh balance'}</button>
              </div>
              {tokendanceBalance && <p className="mt-2 text-sm">{lang === 'zh' ? `可用余额：${(tokendanceBalance.balance / 1_000_000).toFixed(2)} 元` : `Available balance: ¥${(tokendanceBalance.balance / 1_000_000).toFixed(2)}`}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label htmlFor="tokendance-amount" className="text-sm">{lang === 'zh' ? '充值金额（元）' : 'Top-up amount (CNY)'}</label>
                <input id="tokendance-amount" inputMode="numeric" pattern="[0-9]*" value={tokendanceAmount} onChange={event => setTokendanceAmount(event.target.value)} className="input-field w-28" />
                <button type="button" onClick={() => void handleTokendanceTopUp()} disabled={creatingTokendancePayment} className="btn-secondary inline-flex items-center gap-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50">
                  {creatingTokendancePayment ? <RefreshCw size={14} className="animate-spin" aria-hidden="true" /> : <Wallet size={14} aria-hidden="true" />}
                  {creatingTokendancePayment ? (lang === 'zh' ? '正在创建...' : 'Creating...') : (lang === 'zh' ? '创建充值会话' : 'Create top-up')}
                </button>
              </div>
              {tokendancePayment && (
                <div
                  className="mt-3 border-t border-[var(--border)] pt-3"
                  role={tokendancePayment.status === 'failed' || tokendancePayment.status === 'closed' || tokendancePayment.status === 'refunded' ? 'alert' : 'status'}
                  aria-live={tokendancePayment.status === 'failed' || tokendancePayment.status === 'closed' || tokendancePayment.status === 'refunded' ? 'assertive' : 'polite'}
                >
                  {tokendancePayment.status === 'paid' ? (
                    <div className="flex items-start gap-3 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-3 text-[var(--status-success-fg)]">
                      <CircleCheck size={22} className="mt-0.5 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-base font-bold">
                          {lang === 'zh' ? '充值已到账' : 'Top-up received'}
                        </p>
                        <p className="mt-1 text-sm">
                          {lang === 'zh'
                            ? `充值金额 ¥${tokendancePayment.amount} 已到账，余额已更新。`
                            : `Your ¥${tokendancePayment.amount} top-up has arrived and the balance is updated.`}
                        </p>
                      </div>
                    </div>
                  ) : (tokendancePayment.status === 'failed' || tokendancePayment.status === 'closed' || tokendancePayment.status === 'refunded') ? (
                    <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-[var(--status-danger-fg)]">
                      <div className="flex items-start gap-3">
                        <CircleX size={22} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-base font-bold">
                            {lang === 'zh'
                              ? `充值${tokendancePayment.status === 'closed' ? '已取消' : tokendancePayment.status === 'refunded' ? '已退款' : '失败'}`
                              : `Top-up ${tokendancePayment.status === 'closed' ? 'cancelled' : tokendancePayment.status === 'refunded' ? 'refunded' : 'failed'}`}
                          </p>
                          <p className="mt-1 text-sm">
                            {lang === 'zh' ? '本次充值未完成，如需帮助请联系客服处理。' : 'This top-up was not completed. Contact support if you need help.'}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold">
                            <a
                              href="mailto:18682408521@163.com"
                              aria-label={lang === 'zh' ? '联系客服：18682408521@163.com' : 'Contact support: 18682408521@163.com'}
                              className="inline-flex min-h-11 min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-[var(--status-danger-border)] bg-[var(--mac-surface)] px-2 underline decoration-current/40 underline-offset-2 hover:opacity-90"
                            >
                              <Mail size={15} aria-hidden="true" />
                              <span>{lang === 'zh' ? '联系客服：' : 'Contact support: '}</span>
                              <span className="whitespace-nowrap">18682408521@163.com</span>
                            </a>
                            <span className="inline-flex min-h-11 items-center gap-1.5">
                              <MessageCircle size={15} aria-hidden="true" />
                              <span>{lang === 'zh' ? '微信：hostrow' : 'WeChat: hostrow'}</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm font-medium">
                      {lang === 'zh' ? '充值状态：等待支付' : 'Payment status: Waiting for payment'}
                    </p>
                  )}
                  {tokendancePayment.status === 'pending' && (
                    <div className="mt-3">
                      <div className="hidden sm:block">
                        <p className="mb-2 text-xs text-[var(--text-secondary)]">
                          {lang === 'zh' ? '请使用手机扫描二维码完成支付，本页面会自动刷新到账状态。' : 'Scan with your phone to pay. This page will refresh the balance automatically.'}
                        </p>
                        {tokendancePaymentQr ? (
                          <Image src={tokendancePaymentQr} alt={lang === 'zh' ? 'TokenDance 充值支付二维码' : 'TokenDance top-up payment QR code'} width={220} height={220} unoptimized className="rounded-lg border border-[var(--border)] bg-white p-2" />
                        ) : (
                          <div className="flex h-[220px] w-[220px] items-center justify-center rounded-lg border border-[var(--border)] bg-white text-sm text-gray-600">
                            {lang === 'zh' ? '正在生成支付二维码...' : 'Generating payment QR code...'}
                          </div>
                        )}
                      </div>
                      <a href={tokendancePayment.payment_url} target="_blank" rel="noopener noreferrer" className="btn-primary inline-flex min-h-11 items-center justify-center gap-2 sm:hidden">
                        <ExternalLink size={16} aria-hidden="true" />
                        {lang === 'zh' ? '打开支付页' : 'Open payment page'}
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
            </>
          )}
            </>
          )}
        </div>

        </section>

        <section aria-labelledby="settings-data">
          <h2 id="settings-data" className={styles.sectionTitle}>{lang === 'zh' ? '数据与隐私' : 'Data and privacy'}</h2>
          <div className={`mac-surface ${styles.preferenceRows}`}>
            {!localOnlyMode ? (
              <a href="/account?tab=data" className={`${styles.preferenceRow} ${styles.rowAction}`}>
                <span className="inline-flex min-w-0 items-center gap-2.5"><Database size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /><b>{lang === 'zh' ? '账号中心 · 学习记录与备份' : 'Account Center · Records and backups'}</b></span>
                <ArrowUpRight size={16} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
              </a>
            ) : (
              <button type="button" onClick={() => setShowDataManagement(true)} className={`${styles.preferenceRow} ${styles.rowAction} w-full`}>
                <span className="inline-flex min-w-0 items-center gap-2.5"><Database size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /><span><b>{lang === 'zh' ? '本地数据管理' : 'Local data management'}</b><small>{lang === 'zh' ? '管理当前浏览器中的记录与备份' : 'Manage records and backups in this browser'}</small></span></span>
                <ArrowUpRight size={16} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
              </button>
            )}
            <a href="/account?tab=assistant" className={`${styles.preferenceRow} ${styles.rowAction}`}>
              <span className="inline-flex min-w-0 items-center gap-2.5"><Sparkles size={17} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /><span><b>{lang === 'zh' ? '费曼小助手 · 会话与长期记忆' : 'Feynman Assistant · Sessions and memory'}</b><small>{lang === 'zh' ? '统一在账号中心查看、导出、删除和管理记忆开关' : 'Manage sessions, exports, deletions, and memory settings in Account Center'}</small></span></span>
              <ArrowUpRight size={16} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            </a>
            <a href="/privacy" className={`${styles.preferenceRow} ${styles.rowAction}`}>
              <span className="inline-flex min-w-0 items-center gap-2.5"><FileText size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /><b>{lang === 'zh' ? '隐私政策' : 'Privacy Policy'}</b></span>
              <ArrowUpRight size={16} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            </a>
          </div>
        </section>

        <p className="text-right text-xs text-[var(--text-secondary)]">
          {lang === 'zh' ? '外观、语言与阅读字号均已自动保存。' : 'Appearance, language, and reading font size are saved automatically.'}
        </p>

      </div>

      {showQuoteManager && (
        <PreferenceDialog label={lang === 'zh' ? '金句管理' : 'Quote Manager'} className="max-w-2xl max-h-[85vh] flex flex-col overflow-hidden p-5" onClose={() => setShowQuoteManager(false)}>
            <div className="flex items-center justify-between gap-4 mb-3 shrink-0">
              <div>
                <h2 className="text-xl font-bold">{lang === 'zh' ? '金句管理' : 'Quote Manager'}</h2>
                <p className="text-sm text-[var(--text-secondary)]">
                  {lang === 'zh'
                    ? `共 ${settings.quotes.length} 条（预设 ${presetCount}，自定义 ${customCount}）`
                    : `Total ${settings.quotes.length} (${presetCount} preset, ${customCount} custom)`}
                </p>
              </div>
              <button
                onClick={() => setShowQuoteManager(false)}
                className="btn-secondary px-3 py-2"
                aria-label={lang === 'zh' ? '关闭金句管理' : 'Close quote manager'}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="p-3 bg-[var(--bg-secondary)] rounded-xl shrink-0">
              <h3 className="text-sm font-medium mb-2">
                {lang === 'zh' ? '添加新金句' : 'Add New Quote'}
              </h3>
              <textarea
                value={newQuoteText}
                onChange={(e) => setNewQuoteText(e.target.value)}
                placeholder={lang === 'zh' ? '输入金句内容...' : 'Enter quote text...'}
                className="input-field min-h-[60px] resize-y mb-2"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newQuoteAuthor}
                  onChange={(e) => setNewQuoteAuthor(e.target.value)}
                  placeholder={lang === 'zh' ? '作者（选填）' : 'Author (optional)'}
                  className="input-field flex-1"
                />
                <button onClick={addQuote} disabled={!newQuoteText.trim()} className="btn-primary">
                  {lang === 'zh' ? '添加' : 'Add'}
                </button>
              </div>
            </div>

            <div className="mt-3 min-h-0 flex flex-1 flex-col">
              <div className="flex items-center justify-between mb-2 shrink-0">
                <h3 className="text-sm font-medium">
                  {lang === 'zh' ? '金句列表' : 'Quote List'}
                </h3>
                <button onClick={resetToDefault} className="text-xs text-[var(--accent)] hover:underline">
                  {lang === 'zh' ? '恢复默认' : 'Reset to Default'}
                </button>
              </div>

              {quoteStatus && (
                <div role="status" className="mb-3 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-3 text-sm text-[var(--status-success-fg)]">
                  {quoteStatus}
                </div>
              )}

              {settings.quotes.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)] text-center py-4">
                  {lang === 'zh' ? '暂无金句，请添加或恢复默认' : 'No quotes, please add or reset'}
                </p>
              ) : (
                <div className="space-y-2 min-h-0 flex-1 overflow-y-auto pr-1">
                  {settings.quotes.map((quote, idx) => (
                    <div key={idx} className="bg-[var(--bg-secondary)] rounded-xl p-3">
                      {editingIndex === idx ? (
                        <div className="space-y-2">
                          <textarea
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            className="input-field min-h-[60px] resize-y"
                            autoFocus
                          />
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={editAuthor}
                              onChange={(e) => setEditAuthor(e.target.value)}
                              placeholder={lang === 'zh' ? '作者' : 'Author'}
                              className="input-field flex-1"
                            />
                            <button onClick={saveEdit} className="btn-primary text-sm py-2">
                              {lang === 'zh' ? '保存' : 'Save'}
                            </button>
                            <button onClick={cancelEdit} className="btn-secondary text-sm py-2">
                              {lang === 'zh' ? '取消' : 'Cancel'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-2">
                          <div className="flex-1 min-w-0">
                            {quote.isPreset && (
                              <span className="text-xs bg-[var(--accent)]/20 text-[var(--accent)] px-2 py-0.5 rounded">
                                {lang === 'zh' ? '预设' : 'Preset'}
                              </span>
                            )}
                            <p className="text-sm mt-1">"{quote.text}"</p>
                            <p className="text-xs text-[var(--text-secondary)] mt-1">- {quote.author}</p>
                          </div>
                          <div className="flex gap-1 shrink-0">
                            <button
                              onClick={() => startEdit(idx)}
                              className="text-[var(--accent)] hover:bg-[var(--accent)]/10 p-1.5 rounded"
                              aria-label={lang === 'zh' ? '编辑金句' : 'Edit quote'}
                              data-tip={lang === 'zh' ? '编辑' : 'Edit'}
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </button>
                            <button
                              onClick={() => removeQuote(idx)}
                              className="text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] p-1.5 rounded"
                              aria-label={lang === 'zh' ? '删除金句' : 'Delete quote'}
                              data-tip={lang === 'zh' ? '删除' : 'Delete'}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
        </PreferenceDialog>
      )}

      {showDataManagement && (
        <PreferenceDialog label={lang === 'zh' ? '数据管理' : 'Data Management'} className="product-dialog max-w-md max-h-[calc(100dvh-32px)]" onClose={closeDataManagement}>
            <div className="product-dialog-header">
              <div>
                <h2 className="text-xl font-bold">{lang === 'zh' ? '数据管理' : 'Data Management'}</h2>
                <p className="text-sm text-[var(--text-secondary)]">
                  {dataStatsError
                    ? (lang === 'zh' ? '统计读取失败' : 'Statistics unavailable')
                    : lang === 'zh'
                    ? `共 ${dataStats.totalBooks} 本书，数据大小 ${dataStats.dataSize}`
                    : `${dataStats.totalBooks} books, ${dataStats.dataSize}`}
                </p>
              </div>
              <button
                onClick={closeDataManagement}
                disabled={migrating || importing || clearingData || exporting}
                className="btn-secondary px-3 py-2 disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label={lang === 'zh' ? '关闭数据管理' : 'Close data management'}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="product-dialog-body">
            <div className="mb-4 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={19} className="mt-0.5 shrink-0 text-[var(--status-warning-fg)]" aria-hidden="true" />
                <div className="text-sm leading-5">
                  <p className="font-semibold text-[var(--status-warning-fg)]">
                    {localOnlyMode ? (lang === 'zh' ? '当前浏览器中的学习记录' : 'Learning records in this browser') : (lang === 'zh' ? '学习记录与本机历史导入' : 'Learning records and local history')}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {localOnlyMode
                      ? (lang === 'zh' ? '本地模式下，书籍、笔记和学习记录仅保存在当前浏览器。请先导出备份再清理网站数据；账号登录启用后，可将这些记录导入自己的账号。' : 'In local mode, books, notes, and learning records stay in this browser. Export a backup before clearing site data. When sign-in is enabled, you can import these records into your account.')
                      : (lang === 'zh' ? '在账号中心整理个人书架、笔记和练习记录。旧版本尚未迁移的记录仍只在当前浏览器，请先导入账号或导出备份，再清理网站数据。' : 'Organize your library, notes, and practice in Account Center. Unmigrated records from older versions remain only in this browser; import or back them up before clearing site data.')}
                  </p>
                  <p className="mt-2 text-xs text-[var(--text-secondary)]">
                    {localOnlyMode
                      ? (lang === 'zh' ? '本地数据会持续保存；导出用于主动备份或备案完成后的迁移。数据较大时会自动分卷，导入时需一次选择全部分卷。' : 'Local data is saved continuously. Export is useful for a manual backup or migration after filing. Large backups are split automatically; select every part together when importing.')
                      : (lang === 'zh' ? '日常修改会自动保存；需要保留副本或迁移记录时，可使用导出。较大的备份会自动分卷，导入时需一次选择全部分卷。' : 'Daily changes are saved automatically. Export a copy when you need a backup or want to move records. Large backups are split automatically; select every part together when importing.')}
                  </p>
                  <p className="mt-2 text-xs text-[var(--text-secondary)]">
                    <strong className="text-[var(--status-warning-fg)]">
                      {lang === 'zh' ? '备份文件未加密：' : 'Backups are not encrypted: '}
                    </strong>
                    {lang === 'zh'
                      ? '其中包含完整书籍原文、笔记、教学实践、角色问答和 AI Token 用量记录，请只保存在可信设备或存储介质中；API Key 不会被导出。'
                      : 'They contain full book text, notes, teaching practice, persona Q&A, and AI token usage records. Store them only on trusted devices or media. The API key is excluded.'}
                  </p>
                  <p className="mt-2 text-xs font-medium">
                    {lastBackupAt
                      ? (lang === 'zh'
                        ? `最近一次导出备份：${new Date(lastBackupAt).toLocaleString('zh-CN')}`
                        : `Last exported backup: ${new Date(lastBackupAt).toLocaleString('en-US')}`)
                      : (lang === 'zh' ? '尚未导出备份' : 'No exported backup yet')}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between p-3 bg-[var(--bg-secondary)] rounded-lg mb-3">
              <div className="flex items-center gap-2">
                <HardDrive size={20} className="text-[var(--accent-secondary)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium">{lang === 'zh' ? '本机历史数据状态' : 'Legacy local data status'}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {dbInfo.usingIndexedDB
                      ? (localOnlyMode ? (lang === 'zh' ? 'IndexedDB（备案期间本地模式）' : 'IndexedDB (local-only mode during filing)') : (lang === 'zh' ? 'IndexedDB（仅用于历史迁移）' : 'IndexedDB (legacy migration only)'))
                      : (lang === 'zh' ? 'LocalStorage（旧版兼容数据）' : 'LocalStorage (legacy compatibility data)')}
                  </div>
                </div>
              </div>
              {!dbInfo.usingIndexedDB && dbInfo.needsMigration && (
                <button
                  onClick={handleMigration}
                  disabled={migrating}
                  className="px-3 py-1 text-xs bg-[var(--accent)] text-[var(--mac-on-accent)] rounded-lg hover:opacity-80 disabled:opacity-50"
                >
                  {migrating
                    ? (lang === 'zh' ? '迁移中...' : 'Migrating...')
                    : (lang === 'zh' ? '整理历史数据' : 'Prepare legacy data')}
                </button>
              )}
            </div>

            {dataStatsError ? (
              <div role="alert" className="mb-3 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]">
                {lang === 'zh' ? '无法读取本地数据统计，请刷新页面后重试。' : 'Local data statistics could not be read. Refresh and try again.'}
              </div>
            ) : <div className="grid grid-cols-2 gap-3 text-sm mb-3">
              <div className="bg-[var(--bg-secondary)] p-3 rounded-lg text-center">
                <div className="text-2xl font-bold text-[var(--accent)]">{dataStats.totalBooks}</div>
                <div className="text-[var(--text-secondary)] text-xs">{lang === 'zh' ? '书籍' : 'Books'}</div>
              </div>
              <div className="bg-[var(--bg-secondary)] p-3 rounded-lg text-center">
                <div className="text-2xl font-bold text-[var(--accent)]">{dataStats.totalNotes}</div>
                <div className="text-[var(--text-secondary)] text-xs">{lang === 'zh' ? '笔记' : 'Notes'}</div>
              </div>
              <div className="bg-[var(--bg-secondary)] p-3 rounded-lg text-center">
                <div className="text-2xl font-bold text-[var(--accent)]">{dataStats.totalPractices}</div>
                <div className="text-[var(--text-secondary)] text-xs">{lang === 'zh' ? '实践' : 'Practices'}</div>
              </div>
              <div className="bg-[var(--bg-secondary)] p-3 rounded-lg text-center">
                <div className="text-2xl font-bold text-[var(--accent)]">{dataStats.dataSize}</div>
                <div className="text-[var(--text-secondary)] text-xs">{lang === 'zh' ? '大小' : 'Size'}</div>
              </div>
            </div>}

            <div className="mb-3 rounded-lg border border-[var(--accent)]/25 bg-[var(--accent)]/8 p-3">
              <div className="mb-2 flex items-center gap-2">
                <Gauge size={18} className="text-[var(--accent)]" aria-hidden="true" />
                <span className="text-sm font-medium">{lang === 'zh' ? 'AI Token 实际用量' : 'Actual AI Token Usage'}</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                <span>{lang === 'zh' ? '已记录请求' : 'Recorded requests'}</span>
                <strong className="text-right text-[var(--text-primary)]">{aiUsageSummary.requestCount.toLocaleString()}</strong>
                <span>{lang === 'zh' ? '输入 Token' : 'Input tokens'}</span>
                <strong className="text-right text-[var(--text-primary)]">{aiUsageSummary.promptTokens.toLocaleString()}</strong>
                <span>{lang === 'zh' ? '输出 Token' : 'Output tokens'}</span>
                <strong className="text-right text-[var(--text-primary)]">{aiUsageSummary.completionTokens.toLocaleString()}</strong>
                <span>{lang === 'zh' ? '合计 Token' : 'Total tokens'}</span>
                <strong className="text-right text-[var(--accent)]">{aiUsageSummary.totalTokens.toLocaleString()}</strong>
              </div>
              <p className="mt-2 text-xs text-[var(--text-secondary)]">
                {lang === 'zh'
                  ? '这里汇总接口返回的实际 Token 用量。TokenDance 调用的实际扣费以 TokenDance 账户账单为准，其他渠道请查看对应账户账单。请求频率、并发和每日 Token 用量受服务上限约束。'
                  : 'These are actual token counts returned by the API. Charges for TokenDance calls follow your TokenDance account bill. For other providers, check the corresponding account bill. Service limits apply to request frequency, concurrency, and daily token usage.'}
              </p>
            </div>

            <div className="flex gap-2">
              <button onClick={handleExport} disabled={migrating || importing || clearingData || exporting} className="btn-secondary flex flex-1 items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed">
                <Download size={16} className="text-emerald-500" aria-hidden="true" />
                {exporting
                  ? (lang === 'zh' ? '正在导出...' : 'Exporting...')
                  : (lang === 'zh' ? '导出数据' : 'Export')}
              </button>
              <button
                onClick={() => {
                  setImportError(null)
                  setImportPreview(null)
                  setImportFiles([])
                  if (fileInputRef.current) fileInputRef.current.value = ''
                  setShowImportModal(true)
                }}
                disabled={migrating || importing || clearingData}
                className="btn-secondary flex flex-1 items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Upload size={16} className="text-[var(--accent)]" aria-hidden="true" />
                {lang === 'zh' ? '导入数据' : 'Import'}
              </button>
              <button
                onClick={handleClearData}
                disabled={migrating || importing || clearingData}
                className="flex items-center justify-center px-4 py-2 text-[var(--status-danger-fg)] border border-[var(--status-danger-border)] rounded-xl hover:bg-[var(--status-danger-bg)] disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label={lang === 'zh' ? '清除所有数据' : 'Clear all data'}
              >
                <Trash2 size={18} aria-hidden="true" />
              </button>
            </div>

            {dataOperationStatus && (
              <div
                role={dataOperationStatus.type === 'error' ? 'alert' : 'status'}
                className={`mt-3 rounded-lg border p-3 text-sm ${
                  dataOperationStatus.type === 'success'
                    ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                    : dataOperationStatus.type === 'error'
                      ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                      : 'border-[var(--accent)]/35 bg-[var(--accent)]/8 text-[var(--accent)]'
                }`}
              >
                {dataOperationStatus.message}
              </div>
            )}

            {pendingBackupDownload && (
              <div role="status" className="mt-3 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/8 p-3 text-sm">
                <p className="font-medium text-[var(--accent)]">
                  {lang === 'zh' ? '请确认备份文件是否已保存' : 'Confirm that the backup file was saved'}
                </p>
                <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                  {lang === 'zh'
                    ? `下载已经发起，但当前浏览器无法确认文件是否真正保存到本地。请先在下载列表中确认 ${pendingBackupDownload.fileCount} 个${pendingBackupDownload.format === 'multipart' ? '分卷' : '备份'}文件全部保存成功，再登记本次备份。`
                    : `The download started, but this browser cannot confirm it was saved. Confirm that all ${pendingBackupDownload.fileCount} ${pendingBackupDownload.format === 'multipart' ? 'backup parts' : 'backup file'} were saved before recording this backup.`}
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={recordBackupCompleted} className="btn-primary flex-1 text-sm py-2">
                    {lang === 'zh' ? '确认已保存' : 'Confirm saved'}
                  </button>
                  <button type="button" onClick={() => setPendingBackupDownload(null)} className="btn-secondary text-sm py-2">
                    {lang === 'zh' ? '未保存' : 'Not saved'}
                  </button>
                </div>
              </div>
            )}

            </div>
            <div className="product-dialog-footer">
              <button type="button" onClick={closeDataManagement} disabled={migrating || importing || clearingData || exporting} className="btn-secondary w-full disabled:opacity-50 disabled:cursor-not-allowed">
                {lang === 'zh' ? '完成' : 'Done'}
              </button>
            </div>
        </PreferenceDialog>
      )}

      {/* 数据导入模态框 */}
      {showImportModal && (
        <PreferenceDialog label={lang === 'zh' ? '导入数据' : 'Import Data'} className="product-dialog max-w-md max-h-[calc(100dvh-32px)]" onClose={closeImportModal}>
            <div className="product-dialog-header product-dialog-header-compact">
            <h2 className="text-xl font-bold">
              <span className="flex items-center gap-2">
                <Upload size={20} className="text-[var(--accent)]" aria-hidden="true" />
                {lang === 'zh' ? '导入数据' : 'Import Data'}
              </span>
            </h2>
            </div>
            <div className="product-dialog-body">

            {/* 文件选择 */}
            <div className="mb-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.feynman-part,application/json,application/octet-stream"
                multiple
                onChange={handleImportFileSelect}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={readingImport}
                className="btn-secondary w-full"
              >
                {readingImport
                  ? (lang === 'zh' ? '正在校验备份...' : 'Validating backup...')
                  : (lang === 'zh' ? '选择 JSON 或全部分卷文件' : 'Select JSON or all backup parts')}
              </button>
              {importFiles.length > 0 && (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  {lang === 'zh' ? `已选择 ${importFiles.length} 个文件` : `${importFiles.length} file(s) selected`}
                </p>
              )}
            </div>

            {/* 错误提示 */}
            {importError && (
              <div className="mb-4 p-3 bg-[var(--status-danger-bg)] border border-[var(--status-danger-border)] rounded-lg text-[var(--status-danger-fg)] text-sm">
                {importError}
              </div>
            )}

            {/* 预览信息 */}
            {importPreview && (
              <div className="mb-4 p-3 bg-[var(--bg-secondary)] rounded-lg">
                <div className="text-sm font-medium mb-2">
                  {lang === 'zh' ? '备份内容：' : 'Backup contains:'}
                </div>
                <div className="text-sm text-[var(--text-secondary)] space-y-1">
                  <div>• {importPreview.books.length} {lang === 'zh' ? '本书' : 'books'}</div>
                  <div>• {importPreview.aiUsageRecords.length.toLocaleString()} {lang === 'zh' ? '条 AI Token 用量记录' : 'AI token usage records'}</div>
                  <div>• {new Date(importPreview.exportDate).toLocaleString()}</div>
                  <div>• {lang === 'zh' ? '数据版本' : 'Version'} v{importPreview.version}</div>
                </div>
              </div>
            )}

            {/* 导入选项 */}
            {importPreview && (
              <div className="mb-4 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importOptions.importSettings}
                    onChange={e => setImportOptions({ ...importOptions, importSettings: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                  <span className="text-sm">{lang === 'zh' ? '导入设置（不含 API Key）' : 'Import settings (excluding API Key)'}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importOptions.importBooks}
                    onChange={e => setImportOptions({ ...importOptions, importBooks: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                  <span className="text-sm">{lang === 'zh' ? '导入书籍数据' : 'Import book data'}</span>
                </label>
                {importOptions.importBooks && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={importOptions.mergeBooks}
                      onChange={e => setImportOptions({ ...importOptions, mergeBooks: e.target.checked })}
                      className="w-4 h-4 accent-[var(--accent)]"
                    />
                    <span className="text-sm">{lang === 'zh' ? '合并模式（保留现有书籍）' : 'Merge mode (keep existing books)'}</span>
                  </label>
                )}
              </div>
            )}

            {/* 按钮 */}
            </div>
            <div className="product-dialog-footer">
            <div className="flex w-full gap-2">
              <button
                onClick={closeImportModal}
                className="btn-secondary flex-1"
                disabled={importing || readingImport}
              >
                {lang === 'zh' ? '取消' : 'Cancel'}
              </button>
              <button
                onClick={handleConfirmImport}
                className="btn-primary flex-1"
                disabled={!importPreview || importing || readingImport || (!importOptions.importSettings && !importOptions.importBooks)}
              >
                {importing ? (lang === 'zh' ? '导入中...' : 'Importing...') : (lang === 'zh' ? '导入' : 'Import')}
              </button>
            </div>
            </div>
        </PreferenceDialog>
      )}

      {showConsentPolicy && (
        <PreferenceDialog labelledBy="consent-policy-title" initialFocus={consentAcceptRef} priority className="!max-w-xl max-h-[85vh] flex flex-col overflow-hidden !p-0" onClose={closeConsentPolicy}>
            <div className="mac-glass flex shrink-0 items-center justify-between gap-2 px-5 py-4">
              <div>
                <h2 id="consent-policy-title" className="flex items-center gap-2 text-lg font-bold">
                  <FileText size={19} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  {consentPolicy.title}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{consentPolicy.lastUpdated}</p>
              </div>
              <button type="button" onClick={closeConsentPolicy} disabled={updatingAiPrivacy} className="icon-button h-10 w-10 shrink-0" aria-label={lang === 'zh' ? '关闭隐私政策' : 'Close privacy policy'}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm leading-6 text-[var(--text-secondary)]">
              <p className="mb-3 font-medium text-[var(--text-primary)]">
                {lang === 'zh' ? '启用 AI 功能前，请确认以下数据传输要点：' : 'Before enabling AI features, please confirm these data transfer details:'}
              </p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  {lang === 'zh'
                    ? '仅在您主动触发分析、评估、推荐或费曼小助手时，才会发送当前任务所需的书籍信息、选段或提问内容至所选大模型服务。'
                    : 'Only when you trigger analysis, evaluation, recommendations, or Feynman Assistant will the required book context, excerpts, or prompt be sent to the selected LLM service.'}
                </li>
                <li>
                  {lang === 'zh'
                    ? '您的 API Key 加密存储在账号服务端，不会写入浏览器明文或导出备份；AI 调用费用由您所选渠道的账户承担。'
                    : 'Your API key is stored encrypted on the server and excluded from browser plaintext and backups; AI usage is billed to your chosen provider account.'}
                </li>
                <li>
                  {lang === 'zh'
                    ? '您随时可在此页面关闭此开关撤回授权，或删除 API Key 停用全部 AI 功能。'
                    : 'You can revoke consent at any time by toggling this switch off or deleting your API key.'}
                </li>
              </ul>
              <p className="mt-4 text-xs">
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline">
                  {lang === 'zh' ? '阅读完整隐私政策全文' : 'Read full Privacy Policy'}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              </p>
            </div>

            <div className="shrink-0 border-t border-[var(--border)] px-5 py-4">
              {apiKeyConsentError && (
                <p role="alert" className="mb-3 text-sm text-[var(--status-danger-fg)]">
                  {apiKeyConsentError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeConsentPolicy}
                  disabled={updatingAiPrivacy}
                  className="btn-secondary min-h-11 px-4"
                >
                  {lang === 'zh' ? '取消' : 'Cancel'}
                </button>
                <button
                  ref={consentAcceptRef}
                  type="button"
                  onClick={() => void acceptConsentPolicy()}
                  disabled={updatingAiPrivacy}
                  className="btn-primary flex min-h-11 items-center justify-center gap-2 px-5"
                >
                  <Check size={17} aria-hidden="true" />
                  {updatingAiPrivacy
                    ? (lang === 'zh' ? '正在保存...' : 'Saving...')
                    : (lang === 'zh' ? '已阅读并同意' : 'I have read and agree')}
                </button>
              </div>
            </div>
        </PreferenceDialog>
      )}
    </div>
  )
}
