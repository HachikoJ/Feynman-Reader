'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowLeft, CircleX, ExternalLink, LogIn, RefreshCw, ShieldCheck, UserRound } from 'lucide-react'
import { getAccount, isLocalAuthBypassEnabled, isWatchaOAuthEnabled, safeAccountReturnTo, tokendanceLoginHref, type AccountUser } from '@/lib/accountClient'
import WatchaLogo from '@/components/WatchaLogo'
import styles from '@/components/PreferenceSurfaces.module.css'

export default function LoginPage() {
  const localOnlyMode = isLocalAuthBypassEnabled()
  const watchaEnabled = isWatchaOAuthEnabled()
  const [oauthStatus, setOauthStatus] = useState<'cancelled' | 'error' | null>(null)
  const [returnTo, setReturnTo] = useState('/')
  const [user, setUser] = useState<AccountUser | null>(null)
  const [checking, setChecking] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [mode, setMode] = useState<'password' | 'register'>('password')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const nextReturnTo = url.searchParams.get('returnTo')
    if (nextReturnTo) setReturnTo(safeAccountReturnTo(nextReturnTo))
    const status = url.searchParams.get('auth')
    if (status !== 'cancelled' && status !== 'error') return
    setOauthStatus(status)
    url.searchParams.delete('auth')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  useEffect(() => {
    if (localOnlyMode) {
      setChecking(false)
      return
    }
    void getAccount().then(state => setUser(state.user)).catch(() => setLoadError('暂时无法读取登录状态，请刷新页面重试。')).finally(() => setChecking(false))
  }, [localOnlyMode])

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setSubmitError(null)
    try {
      const endpoint = mode === 'register' ? '/api/auth/password/register/' : '/api/auth/password/login/'
      const payload = mode === 'register' ? { username, password, email } : { username, password }
      const response = await fetch(endpoint, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await response.json().catch(() => ({})) as { error?: string; user?: AccountUser }
      if (!response.ok) throw new Error(data.error || (mode === 'register' ? '注册失败。' : '登录失败。'))
      window.location.assign(safeAccountReturnTo(returnTo))
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '操作失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className={styles.route}>
      <section className={styles.login} aria-labelledby="login-title">
        <Link href="/" className={`mac-glass ${styles.backControl}`}>
          <ArrowLeft size={16} aria-hidden="true" />
          返回费曼读书助手
        </Link>
        <div className={`mac-surface ${styles.loginPanel} ${styles.activatedPanel}`}>
          <div className={styles.loginIcon}>
            {(user ? Boolean(user.tokendanceSubject) : watchaEnabled && !localOnlyMode) ? <WatchaLogo size={48} variant="rounded" /> : <UserRound size={26} aria-hidden="true" />}
          </div>
          <h1 id="login-title" className={styles.pageTitle}>登录费曼读书助手</h1>
          <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">{localOnlyMode ? '当前使用本地数据模式。' : watchaEnabled ? '使用【观猹】登录，开始自己的阅读与练习，继续整理书架、笔记和学习记录。' : '使用用户名和密码注册或登录，开始自己的阅读与练习。'}</p>
          {oauthStatus === 'cancelled' && (
            <div className="mt-6 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4" role="status">
              <div className="flex items-center gap-2 font-medium text-[var(--status-warning-fg)]">
                <CircleX size={18} aria-hidden="true" />
                <span>已取消登录</span>
              </div>
              <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">你没有完成【观猹】授权，账号信息未发生变化。准备好后可以重新点击登录。</p>
            </div>
          )}
          {oauthStatus === 'error' && (
            <div className="mt-6 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-4" role="alert">
              <div className="flex items-center gap-2 font-medium text-[var(--status-danger-fg)]">
                <CircleX size={18} aria-hidden="true" />
                <span>登录未完成</span>
              </div>
              <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">观猹登录暂未完成，请重新尝试；如果问题持续，请稍后再试。</p>
            </div>
          )}
          {checking ? (
            <div className="mt-6 flex min-h-11 items-center justify-center text-sm text-[var(--text-secondary)]" role="status">
              <RefreshCw size={16} className="mr-2 animate-spin" aria-hidden="true" />正在检查登录状态
            </div>
          ) : loadError ? (
            <div className="mt-6 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4" role="alert">
              <p className="text-sm text-[var(--status-warning-fg)]">{loadError}</p>
              <button type="button" onClick={() => window.location.reload()} className="btn-secondary mt-4 inline-flex min-h-11 items-center gap-2">
                <RefreshCw size={16} aria-hidden="true" />重新检查
              </button>
            </div>
          ) : localOnlyMode ? (
            <div className="mt-6 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/8 p-4" role="status">
              <p className="font-medium">当前使用本地模式</p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">请返回费曼读书助手，在设置中管理本机记录。账号登录启用后，可将本机历史记录导入自己的账号。</p>
              <Link href="/" className="btn-primary mt-4 inline-flex min-h-11 items-center gap-2"><ArrowLeft size={16} aria-hidden="true" />返回书架</Link>
            </div>
          ) : user ? (
            <div className="mt-6 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-4" role="status">
              <p className="font-medium text-[var(--status-success-fg)]">你已经登录</p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">当前使用{user.tokendanceSubject ? '观猹账号' : '费曼读书助手账号'}。</p>
              <Link href="/account" className="btn-primary mt-4 inline-flex min-h-11 items-center gap-2">
                <ShieldCheck size={16} aria-hidden="true" />打开账号中心
              </Link>
            </div>
          ) : watchaEnabled ? (
              <>
                <a href={tokendanceLoginHref(returnTo)} className="btn-primary mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2"><WatchaLogo size={24} />使用【观猹】登录<ExternalLink size={16} aria-hidden="true" /></a>
                <p className="mt-3 text-xs leading-5 text-[var(--text-secondary)]">【观猹】是当前唯一登录方式。曾使用用户名和密码的用户，可在账号中心合并原有学习记录。</p>
              </>
            ) : (
              <>
              <div className={styles.loginSwitch} data-register={mode === 'register'} role="group" aria-label="登录方式">
                <button type="button" className={styles.loginOption} aria-pressed={mode === 'password'} onClick={() => { setMode('password'); setSubmitError(null) }}>账号登录</button>
                <button type="button" className={styles.loginOption} aria-pressed={mode === 'register'} onClick={() => { setMode('register'); setSubmitError(null) }}>注册账号</button>
              </div>
              <form className="mt-4 space-y-3" onSubmit={submitPassword}>
                {submitError && (
                  <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]" role="alert">
                    {submitError}
                  </div>
                )}
                <label className="block text-sm font-medium"><span className="mb-1.5 block text-[var(--text-primary)]">用户名</span><input required minLength={3} maxLength={32} value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" placeholder="输入用户名" className="input-field min-h-11 w-full text-base" /></label>
                {mode === 'register' && <label className="block text-sm font-medium"><span className="mb-1.5 block text-[var(--text-primary)]">邮箱</span><input required type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" placeholder="name@example.com" className="input-field min-h-11 w-full text-base" /></label>}
                <label className="block text-sm font-medium"><span className="mb-1.5 block text-[var(--text-primary)]">密码</span><input required minLength={8} maxLength={128} type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} placeholder="至少 8 个字符" className="input-field min-h-11 w-full text-base" /></label>
                <button type="submit" disabled={busy} className="btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2"><LogIn size={17} aria-hidden="true" />{busy ? '处理中…' : mode === 'register' ? '注册并登录' : '登录'}</button>
              </form>
              <p className="mt-3 text-xs leading-5 text-[var(--text-secondary)]">邮箱仅用于账号识别，不需要验证；密码会以加密哈希保存。</p>
              </>
            )
          }
        </div>
      </section>
    </main>
  )
}
