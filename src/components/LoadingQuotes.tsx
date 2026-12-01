'use client'

import { useState, useEffect, useMemo } from 'react'
import { Language } from '@/lib/i18n'
import type { CustomQuote } from '@/lib/store'
import { defaultQuotesEn, defaultQuotesZh, pickQuoteWithPriority, prioritizeQuotes } from '@/lib/defaultQuotes'
import AppIcon from './AppIcon'

export { defaultQuotesEn, defaultQuotesZh }

export function localizePresetQuotes(quotes: CustomQuote[], lang: Language): CustomQuote[] {
  const presets = quotes.filter(quote => quote.isPreset)
  if (presets.length === 0) return quotes

  const localizedPresets = lang === 'zh' ? defaultQuotesZh : defaultQuotesEn
  const alreadyLocalized = presets.length === localizedPresets.length && presets.every((quote, index) => (
    quote.text === localizedPresets[index].text && quote.author === localizedPresets[index].author
  ))
  if (alreadyLocalized) return prioritizeQuotes(quotes)

  return prioritizeQuotes([...localizedPresets, ...quotes.filter(quote => !quote.isPreset)])
}

interface Props {
  lang: Language
  quotes?: CustomQuote[]
}

export default function LoadingQuotes({ lang, quotes = [] }: Props) {
  const [currentIndex, setCurrentIndex] = useState(() => {
    const displayQuotes = quotes.length > 0 ? localizePresetQuotes(quotes, lang) : (lang === 'zh' ? defaultQuotesZh : defaultQuotesEn)
    return Math.max(0, displayQuotes.indexOf(pickQuoteWithPriority(displayQuotes) || displayQuotes[0]))
  })
  const [fade, setFade] = useState(true)

  const displayQuotes = useMemo(() => quotes.length > 0
    ? localizePresetQuotes(quotes, lang)
    : (lang === 'zh' ? defaultQuotesZh : defaultQuotesEn), [quotes, lang])

  useEffect(() => {
    if (displayQuotes.length === 0) return

    let fadeTimer: ReturnType<typeof setTimeout> | null = null
    const interval = setInterval(() => {
      setFade(false)
      fadeTimer = setTimeout(() => {
        fadeTimer = null
        setCurrentIndex(() => Math.max(0, displayQuotes.indexOf(pickQuoteWithPriority(displayQuotes) || displayQuotes[0])))
        setFade(true)
      }, 300)
    }, 4000)

    return () => {
      clearInterval(interval)
      if (fadeTimer !== null) clearTimeout(fadeTimer)
    }
  }, [displayQuotes])

  const spinner = (
    <div className="relative mb-8">
      <div className="w-16 h-16 border-4 border-[var(--accent)]/30 rounded-full" />
      <div className="absolute top-0 left-0 w-16 h-16 border-4 border-transparent border-t-[var(--accent)] rounded-full animate-spin motion-reduce:animate-none" />
      <AppIcon name="library" tone="accent" size={24} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />
    </div>
  )

  if (displayQuotes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12" role="status" aria-busy="true">
        {spinner}
        <p className="text-sm text-[var(--text-secondary)]">
          {lang === 'zh' ? 'AI 正在深度分析中，请稍候...' : 'AI is analyzing, please wait...'}
        </p>
      </div>
    )
  }

  const quote = displayQuotes[currentIndex % displayQuotes.length]
  const formattedQuote = lang === 'zh' ? `「${quote.text}」` : `“${quote.text}”`

  return (
    <div className="flex flex-col items-center justify-center py-12" role="status" aria-busy="true">
      {spinner}

      <div className={`text-center max-w-md transition-opacity duration-300 motion-reduce:transition-none ${fade ? 'opacity-100' : 'opacity-0'}`}>
        <p
          className="text-lg leading-relaxed mb-2 text-[var(--text-primary)]"
          style={{ fontFamily: 'var(--mac-font-serif)' }}
        >
          {formattedQuote}
        </p>
        <p className="text-sm text-[var(--text-secondary)]">— {quote.author}</p>
      </div>

      <div className="flex gap-2 mt-6" aria-hidden="true">
        {Array.from({ length: Math.min(5, displayQuotes.length) }).map((_, idx) => (
          <div
            key={idx}
            className={`h-2 rounded-full transition-all motion-reduce:transition-none ${
              idx === currentIndex % 5 ? 'bg-[var(--accent)] w-4' : 'bg-[var(--border)] w-2'
            }`}
          />
        ))}
      </div>

      <p className="text-sm text-[var(--text-secondary)] mt-6">
        {lang === 'zh' ? 'AI 正在深度分析中，请稍候...' : 'AI is analyzing, please wait...'}
      </p>
    </div>
  )
}
