'use client'

import type { HighlightColor } from '@/lib/store'
import { HIGHLIGHT_COLORS } from '@/lib/readerAnnotations'

/** 划线颜色圆点，阅读器与笔记页共用同一套取值。 */
export const HIGHLIGHT_DOT_CLASSES: Record<HighlightColor, string> = {
  yellow: 'bg-amber-400',
  green: 'bg-emerald-500',
  blue: 'bg-sky-500',
  pink: 'bg-pink-500'
}

export const COLOR_LABELS: Record<'zh' | 'en', Record<HighlightColor, string>> = {
  zh: { yellow: '黄色', green: '绿色', blue: '蓝色', pink: '粉色' },
  en: { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' }
}

export function colorLabel(color: HighlightColor, zh: boolean): string {
  return COLOR_LABELS[zh ? 'zh' : 'en'][color]
}

export default function HighlightColorPicker({
  value,
  onChange,
  zh,
  disabled = false
}: {
  value: HighlightColor
  onChange: (color: HighlightColor) => void
  zh: boolean
  disabled?: boolean
}) {
  return (
    <div className="flex items-center gap-0.5 [@media(pointer:coarse)]:gap-1" role="group" aria-label={zh ? '划线颜色' : 'Highlight color'}>
      {HIGHLIGHT_COLORS.map(color => (
        <button
          key={color}
          type="button"
          disabled={disabled}
          onClick={() => onChange(color)}
          aria-label={colorLabel(color, zh)}
          aria-pressed={value === color}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        >
          <span
            aria-hidden="true"
            className={`h-5 w-5 rounded-full border border-black/15 transition dark:border-white/25 ${HIGHLIGHT_DOT_CLASSES[color]} ${
              value === color ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-card)]' : 'opacity-75 hover:opacity-100'
            }`}
          />
        </button>
      ))}
    </div>
  )
}
