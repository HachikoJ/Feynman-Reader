'use client'

import { useRef } from 'react'
import { BadgePercent, CheckCircle2, Database, ExternalLink, X } from 'lucide-react'
import { Language } from '@/lib/i18n'
import { isWatchaOAuthEnabled } from '@/lib/accountClient'
import { dismissLocalMigrationNotice } from '@/lib/accountMigration'
import { isTokenDanceEnabled } from '@/lib/aiProviderPolicy'
import { useAccountAccess } from './AuthGuard'
import { keepTaskDialogFocus, useTaskDialogFocus } from './useTaskDialogFocus'

interface Props {
  lang: Language
  onClose: () => void
  onOpenSettings?: () => void
}

export const TOKENDANCE_MIGRATION_NOTICE_KEY = 'feynman-tokendance-migration-notice'
export const TOKENDANCE_MIGRATION_NOTICE_VERSION = '2'

const pricingUrl = 'https://tokendance.space/models/deepseek-v4-flash-0731'

export default function TokenDanceMigrationNotice({ lang, onClose, onOpenSettings }: Props) {
  const { hasSignedInAccount, requestLogin } = useAccountAccess()
  const dialogRef = useRef<HTMLElement>(null)
  useTaskDialogFocus(dialogRef)
  const isZh = lang === 'zh'
  const tokenDanceEnabled = isTokenDanceEnabled()
  const handleClose = () => {
    localStorage.setItem(TOKENDANCE_MIGRATION_NOTICE_KEY, TOKENDANCE_MIGRATION_NOTICE_VERSION)
    onClose()
  }
  const handleDismissForever = () => {
    dismissLocalMigrationNotice()
    handleClose()
  }
  const handleConfigureTokenDance = () => {
    if (!hasSignedInAccount) {
      onClose()
      requestLogin(isZh
        ? `请先${isWatchaOAuthEnabled() ? '使用【观猹】' : ''}登录。登录成功后，再为当前账号配置 TokenDance API Key。`
        : `Sign in${isWatchaOAuthEnabled() ? ' with Watcha' : ''} first. After sign-in, configure a TokenDance API key for the current account.`)
      return
    }
    handleClose()
    onOpenSettings?.()
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={handleClose}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tokendance-migration-title"
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            handleClose()
            return
          }
          keepTaskDialogFocus(event)
        }}
        className="mac-dialog flex max-h-[min(88dvh,680px)] w-full max-w-xl flex-col overflow-hidden rounded-t-[22px] sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4 sm:px-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent)]">
              {isZh ? '继续之前的阅读' : 'Continue your reading'}
            </p>
            <h2 id="tokendance-migration-title" className="mt-1 text-lg font-bold sm:text-xl">
              {isZh ? '将本机历史记录导入账号' : 'Import local history into your account'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="icon-button h-10 w-10 shrink-0"
            aria-label={isZh ? '关闭通知' : 'Close notice'}
            data-tip={isZh ? '关闭通知' : 'Close notice'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 text-sm leading-6 sm:px-6 sm:py-5">
          <div className="space-y-4">
          <p className="text-[var(--text-primary)]">
            {isZh
              ? `请${isWatchaOAuthEnabled() ? '使用【观猹】' : ''}登录，在账号中心导入本机已有的书籍和学习记录，继续阅读与练习，并集中管理金句、助手会话和长期记忆。`
              : `Sign in${isWatchaOAuthEnabled() ? ' with Watcha' : ''} and use Account Center to import books and learning records from this browser, continue reading and practice, and manage quotes, assistant sessions, and long-term memories.`}
          </p>

          <div className="rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/8 p-3">
            <p className="font-semibold text-[var(--text-primary)]">
              {isZh ? '检测到本机旧数据时，请在迁移窗口内完成迁移' : 'Migrate detected local history during the migration window'}
            </p>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              {isZh
                ? '登录后，账号中心会显示历史迁移入口。迁移会合并书籍、笔记、实践、问答、金句、助手会话和长期记忆；同一记录冲突时以更新时间较新的内容为准。系统示例书不会上传。'
                : 'After sign-in, Account Center shows the legacy migration entry. It merges books, notes, practice, Q&A, quotes, assistant sessions, and long-term memories. Newer records win conflicts, and the system sample is not uploaded.'}
            </p>
          </div>

          <div className="grid gap-3 border-y border-[var(--border)] py-4 sm:grid-cols-2">
            <div className="flex items-start gap-2.5">
              <Database size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                {isZh ? '只有服务端确认迁移写入成功后，浏览器中的旧用户数据才会清理，并保留已迁移标记。' : 'Legacy browser data is cleared only after the server confirms a successful migration, and a migration marker is retained.'}
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[var(--status-success-fg)]" aria-hidden="true" />
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                {isZh ? '点击下方“不再提醒”会永久关闭自动提醒，同时保留本机数据；账号中心仍保留历史迁移入口。' : 'Choosing “Do not remind me again” below permanently hides the automatic notice while keeping local data; a migration entry remains in Account Center.'}
              </p>
            </div>
          </div>

          <div className="brand-offer flex items-start gap-3 rounded-lg p-4">
            <BadgePercent size={22} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <div>
              <p className="brand-emphasis-coral text-base">
                {isZh ? '先登录账号，再配置 AI' : 'Sign in before configuring AI'}
              </p>
              <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                {isZh
                  ? tokenDanceEnabled
                    ? `请先${isWatchaOAuthEnabled() ? '使用【观猹】' : ''}登录，再为当前账号配置 TokenDance API Key 并同意相关数据传输。API Key 加密保存在服务端，不进入数据备份。`
                    : 'TokenDance 配置将在备案完成后恢复，现有能力和配置不会删除。恢复后可在设置中继续使用。'
                  : tokenDanceEnabled
                    ? `Sign in${isWatchaOAuthEnabled() ? ' with Watcha' : ''} first, then configure a TokenDance API key for the current account and consent to the relevant data transfer. The key is encrypted on the server and excluded from data backups.`
                    : 'TokenDance configuration will return after filing. Existing support and configuration are preserved and can be used again from Settings.'}
              </p>
            </div>
          </div>

          </div>
        </div>

        <div className="shrink-0 border-t border-[var(--border)] px-5 py-3 sm:px-6 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDismissForever}
                className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
              >
                {isZh ? '不再提醒' : 'Do not remind again'}
              </button>
              {tokenDanceEnabled ? (
                <a href={pricingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--accent)] hover:underline">
                  {isZh ? '查看 TokenDance 实时价目' : 'View TokenDance live pricing'}
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              ) : <span className="text-xs text-[var(--text-secondary)]">{isZh ? 'TokenDance 将在备案完成后恢复' : 'TokenDance returns after filing'}</span>}
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              {onOpenSettings && tokenDanceEnabled && (
                <button type="button" onClick={handleConfigureTokenDance} className="btn-secondary min-h-11 flex-1 justify-center text-sm sm:flex-none">
                  {hasSignedInAccount ? (isZh ? '配置 TokenDance' : 'Configure TokenDance') : (isZh ? '登录后配置' : 'Sign in to configure')}
                </button>
              )}
              <a href="/account?tab=data" onClick={handleClose} className="btn-primary min-h-11 flex-1 justify-center text-sm sm:flex-none">
                {isZh ? '前往账号中心' : 'Open Account Center'}
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
