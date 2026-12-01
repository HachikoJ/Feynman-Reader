'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { Language } from '@/lib/i18n'
import {
  AppDialogRequest,
  AppDialogResult,
  AppDialogTone,
  subscribeToAppDialogs
} from '@/lib/appDialog'
import AppIcon, { AppIconName, AppIconTone } from './AppIcon'
import { keepTaskDialogFocus } from './useTaskDialogFocus'

interface Props {
  lang?: Language
}

const TONE_CONFIG: Record<AppDialogTone, {
  icon: AppIconName
  iconTone: AppIconTone
  confirmClass: string
}> = {
  danger: {
    icon: 'alert',
    iconTone: 'red',
    confirmClass: 'rounded-full bg-red-600 px-4 py-3 font-medium text-white transition-colors hover:bg-red-700'
  },
  warning: {
    icon: 'alert',
    iconTone: 'amber',
    confirmClass: 'rounded-full bg-amber-700 px-4 py-3 font-medium text-white transition-colors hover:bg-amber-800'
  },
  info: {
    icon: 'info',
    iconTone: 'blue',
    confirmClass: 'btn-primary px-4 py-3'
  },
  success: {
    icon: 'success',
    iconTone: 'green',
    confirmClass: 'rounded-full bg-emerald-700 px-4 py-3 font-medium text-white transition-colors hover:bg-emerald-800'
  }
}

function readDocumentLang(): Language {
  if (typeof document === 'undefined') return 'zh'
  return document.documentElement.lang?.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

export default function AppDialogHost({ lang }: Props) {
  const [queue, setQueue] = useState<AppDialogRequest[]>([])
  const [inputValue, setInputValue] = useState('')
  const [docLang, setDocLang] = useState<Language>('zh')
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const messageId = useId()
  const active = queue[0] || null
  const activeId = active?.id ?? null
  const resolvedLang = lang ?? docLang

  useEffect(() => {
    if (lang) return
    const syncLang = () => setDocLang(readDocumentLang())
    syncLang()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(syncLang)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
    return () => observer.disconnect()
  }, [lang])

  useEffect(() => subscribeToAppDialogs(request => {
    setQueue(current => [...current, request])
  }), [])

  useEffect(() => {
    if (!active) return
    if (!previousFocusRef.current && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement
    }
    setInputValue(active.defaultValue || '')
    const frame = requestAnimationFrame(() => {
      if (active.kind === 'prompt') inputRef.current?.focus({ preventScroll: true })
      else confirmRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [active, activeId])

  useEffect(() => {
    if (active) return
    const previous = previousFocusRef.current
    previousFocusRef.current = null
    if (previous && previous.isConnected) {
      previous.focus({ preventScroll: true })
    }
  }, [active])

  useEffect(() => {
    if (!active) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [active])

  const finish = useCallback((result: AppDialogResult) => {
    if (!active) return
    setQueue(current => current.slice(1))
    active.resolve(result)
  }, [active])

  const cancel = useCallback(() => {
    if (!active) return
    if (active.kind === 'alert') finish(undefined)
    else if (active.kind === 'confirm') finish(false)
    else finish(null)
  }, [active, finish])

  useEffect(() => {
    if (!active) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
      } else if (event.key === 'Enter' && active.kind === 'prompt') {
        event.preventDefault()
        finish(inputValue)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [active, cancel, finish, inputValue])

  if (!active) return null

  const tone = active.tone || 'info'
  const config = TONE_CONFIG[tone]
  const confirmText = active.confirmText || (active.kind === 'alert'
    ? (resolvedLang === 'zh' ? '我知道了' : 'Got it')
    : (resolvedLang === 'zh' ? '确认' : 'Confirm'))
  const cancelText = active.cancelText || (resolvedLang === 'zh' ? '取消' : 'Cancel')

  return (
    <div
      className="modal-overlay"
      style={{ zIndex: 100 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onClick={cancel}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-content mac-dialog max-w-sm"
        onClick={event => event.stopPropagation()}
        onKeyDown={keepTaskDialogFocus}
      >
        <div className="text-center">
          <AppIcon name={config.icon} tone={config.iconTone} size={46} className="mx-auto mb-4" />
          <h2 id={titleId} className="mb-2 text-xl font-bold">{active.title}</h2>
          <p id={messageId} className="mb-5 whitespace-pre-line text-sm leading-6 text-[var(--text-secondary)]">
            {active.message}
          </p>

          {active.kind === 'prompt' && (
            <label className="mb-5 block text-left text-sm">
              {active.inputLabel && <span className="mb-1 block font-medium">{active.inputLabel}</span>}
              <input
                ref={inputRef}
                value={inputValue}
                onChange={event => setInputValue(event.target.value)}
                placeholder={active.inputPlaceholder}
                className="input-field"
              />
            </label>
          )}

          <div className="flex gap-3">
            {active.kind !== 'alert' && (
              <button type="button" onClick={cancel} className="btn-secondary flex-1">
                {cancelText}
              </button>
            )}
            <button
              ref={confirmRef}
              type="button"
              onClick={() => finish(active.kind === 'prompt' ? inputValue : true)}
              className={`flex-1 ${config.confirmClass}`}
            >
              {confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
