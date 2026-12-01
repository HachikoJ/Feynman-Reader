'use client'

import { useEffect, useState } from 'react'
import type { Language } from '@/lib/i18n'
import AppIcon from './AppIcon'

function readDocumentLang(): Language {
  if (typeof document === 'undefined') return 'zh'
  return document.documentElement.lang?.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

export default function BackToTop({ lang }: { lang?: Language } = {}) {
  const [show, setShow] = useState(false)
  const [docLang, setDocLang] = useState<Language>('zh')

  useEffect(() => {
    const handleScroll = () => {
      setShow(window.scrollY > 200)
    }

    handleScroll()
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    if (lang) return
    const syncLang = () => setDocLang(readDocumentLang())
    syncLang()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(syncLang)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
    return () => observer.disconnect()
  }, [lang])

  const scrollToTop = () => {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })
  }

  if (!show) return null

  const resolvedLang = lang ?? docLang
  const label = resolvedLang === 'zh' ? '返回顶部' : 'Back to top'

  return (
    <button
      type="button"
      onClick={scrollToTop}
      className="mac-back-to-top mac-glass fixed bottom-[calc(var(--mac-dock-height,0px)+16px)] right-4 z-40 flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-primary)] transition-[transform,color,background-color] hover:bg-[var(--accent)] hover:text-[var(--mac-on-accent)] active:scale-95 motion-reduce:transition-none sm:right-6"
      aria-label={label}
      data-tip={label}
    >
      <AppIcon name="arrowUp" size={18} strokeWidth={2.25} />
    </button>
  )
}
