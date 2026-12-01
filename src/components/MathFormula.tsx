'use client'

import { useMemo } from 'react'
import type { Language } from '@/lib/i18n'
import { renderMathHtml } from '@/lib/mathRendering'

export default function MathFormula({ latex, display = false, lang = 'zh' }: { latex: string; display?: boolean; lang?: Language }) {
  const html = useMemo(() => renderMathHtml(latex, display), [display, latex])
  const label = lang === 'zh'
    ? `${display ? '块级' : '行内'}数学公式：${latex}`
    : `${display ? 'Block' : 'Inline'} math formula: ${latex}`

  return display ? (
    <div className="markdown-math-block" role="math" aria-label={label} tabIndex={0} dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <span className="markdown-math-inline" role="math" aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />
  )
}
