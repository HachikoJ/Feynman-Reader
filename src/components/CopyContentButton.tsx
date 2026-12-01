'use client'

import { AlertCircle, Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Language } from '@/lib/i18n'

interface Props {
  content: string
  lang: Language
  label?: string
}

export default function CopyContentButton({ content, lang, label }: Props) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const timerRef = useRef<number | null>(null)
  const isZh = lang === 'zh'

  useEffect(() => () => {
    if (timerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerRef.current)
    }
  }, [])

  const scheduleReset = (delay: number) => {
    if (typeof window === 'undefined') return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setCopied(false)
      setFailed(false)
    }, delay)
  }

  const accessibleLabel = failed
    ? (isZh ? '复制失败' : 'Copy failed')
    : copied
      ? (isZh ? '已复制' : 'Copied')
      : (label || (isZh ? '复制内容' : 'Copy content'))

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setFailed(false)
      setCopied(true)
      scheduleReset(1600)
    } catch {
      setCopied(false)
      setFailed(true)
      scheduleReset(2200)
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-sm transition-colors hover:bg-[var(--bg-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${
        failed
          ? 'text-[var(--status-danger-fg,#b91c1c)]'
          : copied
            ? 'text-[var(--status-success-fg,#15803d)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
      aria-label={accessibleLabel}
      data-tip={accessibleLabel}
    >
      {failed ? (
        <AlertCircle size={16} aria-hidden="true" />
      ) : copied ? (
        <Check size={16} aria-hidden="true" />
      ) : (
        <Copy size={16} aria-hidden="true" />
      )}
      {failed && <span className="text-xs font-medium">{isZh ? '复制失败' : 'Failed'}</span>}
      <span className="sr-only" role="status" aria-live="polite">{accessibleLabel}</span>
    </button>
  )
}
