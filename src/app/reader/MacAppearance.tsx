'use client'

import { useEffect, useId, useState } from 'react'
import type { Language } from '@/lib/i18n'
import type { Theme } from '@/lib/store'

import { WORKSPACE_APPEARANCE_KEY, WORKSPACE_GLASS_DEFAULT, WORKSPACE_GLASS_MAX, WORKSPACE_GLASS_MIN } from '@/lib/workspaceAppearance'

const defaults = { followSystem: false, opacity: WORKSPACE_GLASS_DEFAULT, solid: false }
type Appearance = typeof defaults

export function useMacAppearance(theme: Theme, ready: boolean) {
  const [storedAppearance, setAppearance] = useState<Appearance | null>(null)
  const appearance = storedAppearance ?? defaults

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(WORKSPACE_APPEARANCE_KEY) ?? 'null')
      if (!saved || typeof saved !== 'object') {
        setAppearance(defaults)
        return
      }
      setAppearance({
        followSystem: saved.followSystem === true,
        opacity: typeof saved.opacity === 'number' && Number.isFinite(saved.opacity)
          ? Math.min(WORKSPACE_GLASS_MAX, Math.max(WORKSPACE_GLASS_MIN, saved.opacity))
          : defaults.opacity,
        solid: saved.solid === true
      })
    } catch {
      setAppearance(defaults)
    }
  }, [])

  useEffect(() => {
    if (!ready || !storedAppearance) return
    const root = document.documentElement
    const systemDark = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    const apply = () => {
      root.dataset.theme = storedAppearance.followSystem ? (systemDark?.matches ? 'dark' : 'light') : theme
      root.dataset.macSolid = String(storedAppearance.solid)
      root.style.setProperty('--mac-glass-opacity', `${storedAppearance.opacity}%`)
    }
    apply()
    try {
      localStorage.setItem(WORKSPACE_APPEARANCE_KEY, JSON.stringify({ ...storedAppearance, theme }))
    } catch {
      // The in-memory preference stays available until the page closes.
    }
    if (storedAppearance.followSystem) systemDark?.addEventListener?.('change', apply)
    return () => systemDark?.removeEventListener?.('change', apply)
  }, [storedAppearance, ready, theme])

  const update = (changes: Partial<Appearance>) => setAppearance(current => ({ ...(current ?? defaults), ...changes }))
  return { appearance, update }
}

export function MacAppearanceControls({ appearance, onChange, lang }: {
  appearance: Appearance
  onChange: (changes: Partial<Appearance>) => void
  lang: Language
}) {
  const opacityId = useId()
  const zh = lang === 'zh'
  return (
    <div className="mac-appearance-controls">
      <label className="mac-appearance-row">
        <span>{zh ? '跟随系统深浅色' : 'Match system appearance'}</span>
        <input type="checkbox" checked={appearance.followSystem} onChange={event => onChange({ followSystem: event.target.checked })} />
      </label>
      <div className="mac-appearance-row">
        <label htmlFor={opacityId}>{zh ? '玻璃不透明度' : 'Glass opacity'}</label>
        <div className="mac-opacity-control">
          <input id={opacityId} type="range" min={WORKSPACE_GLASS_MIN} max={WORKSPACE_GLASS_MAX} value={appearance.opacity} disabled={appearance.solid} onChange={event => onChange({ opacity: Number(event.target.value) })} />
          <output htmlFor={opacityId}>{appearance.opacity}%</output>
        </div>
      </div>
      <label className="mac-appearance-row">
        <span>{zh ? '减少透明度' : 'Reduce transparency'}</span>
        <input type="checkbox" checked={appearance.solid} onChange={event => onChange({ solid: event.target.checked })} />
      </label>
    </div>
  )
}
