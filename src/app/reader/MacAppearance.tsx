'use client'

import { Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Language } from '@/lib/i18n'
import { saveSetting, type Theme } from '@/lib/store'
import {
  WORKSPACE_APPEARANCE_KEY,
  WORKSPACE_GLASS_DEFAULT,
  WORKSPACE_GLASS_MAX,
  WORKSPACE_GLASS_MIN
} from '@/lib/workspaceAppearance'

export type ThemeChoice = 'light' | 'dark' | 'system'

export interface MacAppearanceState {
  followSystem: boolean
  opacity: number
  solid: boolean
  theme?: 'light' | 'dark'
}

const defaults: MacAppearanceState = {
  followSystem: false,
  opacity: WORKSPACE_GLASS_DEFAULT,
  solid: false
}

const APPEARANCE_SYNC_EVENT = 'feynman-mac-appearance-sync'

function normalizeTheme(theme?: Theme | string): 'light' | 'dark' {
  return theme === 'dark' || theme === 'cyber' ? 'dark' : 'light'
}

function syncThemeColorMeta(resolvedTheme: 'light' | 'dark') {
  if (typeof document === 'undefined') return
  const color = resolvedTheme === 'dark' ? '#0f1626' : '#f6f8fd'
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-mac-theme-color="true"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    meta.setAttribute('data-mac-theme-color', 'true')
    document.head.appendChild(meta)
  }
  meta.setAttribute('content', color)
}

export function useMacAppearance(theme: Theme, ready: boolean) {
  const [storedAppearance, setAppearance] = useState<MacAppearanceState | null>(null)
  const effectiveTheme = storedAppearance?.theme ?? normalizeTheme(theme)
  const appearance: MacAppearanceState = {
    ...(storedAppearance ?? defaults),
    theme: effectiveTheme
  }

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
        solid: saved.solid === true,
        theme: typeof saved.theme === 'string' ? normalizeTheme(saved.theme) : undefined
      })
    } catch {
      setAppearance(defaults)
    }
  }, [])

  // Keep appearance in sync when the external workspace settings theme changes.
  useEffect(() => {
    const normalized = normalizeTheme(theme)
    setAppearance(current => {
      if (!current || current.theme === normalized) return current
      return { ...current, theme: normalized }
    })
  }, [theme])

  useEffect(() => {
    const onSync = (event: Event) => {
      const detail = (event as CustomEvent<Partial<MacAppearanceState>>).detail
      if (!detail || typeof detail !== 'object') return
      setAppearance(current => ({ ...(current ?? defaults), ...detail }))
    }
    window.addEventListener(APPEARANCE_SYNC_EVENT, onSync)
    return () => window.removeEventListener(APPEARANCE_SYNC_EVENT, onSync)
  }, [])

  useEffect(() => {
    if (!ready || !storedAppearance) return
    const root = document.documentElement
    const systemDark = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    const chosenTheme = storedAppearance.theme ?? normalizeTheme(theme)

    const apply = () => {
      const resolvedTheme: 'light' | 'dark' = storedAppearance.followSystem
        ? (systemDark?.matches ? 'dark' : 'light')
        : chosenTheme
      root.dataset.theme = resolvedTheme
      root.dataset.macSolid = String(storedAppearance.solid)
      root.style.setProperty('--mac-glass-opacity', `${storedAppearance.opacity}%`)
      syncThemeColorMeta(resolvedTheme)
    }

    apply()
    try {
      localStorage.setItem(
        WORKSPACE_APPEARANCE_KEY,
        JSON.stringify({ ...storedAppearance, theme: chosenTheme })
      )
    } catch {
      // The in-memory preference stays available until the page closes.
    }
    if (storedAppearance.followSystem) systemDark?.addEventListener?.('change', apply)
    return () => systemDark?.removeEventListener?.('change', apply)
  }, [storedAppearance, ready, theme])

  const update = (changes: Partial<MacAppearanceState>) => {
    setAppearance(current => {
      const next = { ...(current ?? defaults), ...changes }
      if (changes.theme && typeof saveSetting === 'function') {
        try {
          saveSetting('theme', changes.theme)
        } catch {
          // Ignore persistence errors when mocked or unavailable.
        }
      }
      return next
    })
  }

  return { appearance, update }
}

export function MacAppearanceControls({
  appearance,
  onChange,
  lang,
  theme,
  onThemeChange
}: {
  appearance: MacAppearanceState
  onChange: (changes: Partial<MacAppearanceState>) => void
  lang: Language
  theme?: Theme
  onThemeChange?: (next: 'light' | 'dark') => void
}) {
  const opacityId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const zh = lang === 'zh'

  // Dismiss enclosing <details className="mac-appearance-popover"> on outside pointerdown.
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const details = rootRef.current?.closest('details')
      if (!details || !details.open) return
      if (event.target instanceof Node && !details.contains(event.target)) {
        details.open = false
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [])

  const resolvedStoredTheme = appearance.theme
    ?? (theme ? normalizeTheme(theme) : (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))

  const activeMode: ThemeChoice = appearance.followSystem ? 'system' : resolvedStoredTheme

  const selectThemeMode = (mode: ThemeChoice) => {
    if (mode === 'system') {
      onChange({ followSystem: true })
      window.dispatchEvent(new CustomEvent(APPEARANCE_SYNC_EVENT, { detail: { followSystem: true } }))
      return
    }
    onThemeChange?.(mode)
    onChange({ followSystem: false, theme: mode })
    window.dispatchEvent(new CustomEvent(APPEARANCE_SYNC_EVENT, { detail: { followSystem: false, theme: mode } }))
  }

  return (
    <div ref={rootRef} className="mac-appearance-controls">
      <div className="mac-appearance-row mac-appearance-row-stack">
        <span className="mac-appearance-row-label">{zh ? '外观模式' : 'Appearance'}</span>
        <div className="mac-theme-segment" role="group" aria-label={zh ? '外观模式' : 'Appearance mode'}>
          <button
            type="button"
            className="mac-theme-segment-btn"
            aria-pressed={activeMode === 'light'}
            onClick={() => selectThemeMode('light')}
          >
            <Sun size={14} aria-hidden="true" />
            <span>{zh ? '浅色' : 'Light'}</span>
          </button>
          <button
            type="button"
            className="mac-theme-segment-btn"
            aria-pressed={activeMode === 'dark'}
            onClick={() => selectThemeMode('dark')}
          >
            <Moon size={14} aria-hidden="true" />
            <span>{zh ? '深色' : 'Dark'}</span>
          </button>
          <button
            type="button"
            className="mac-theme-segment-btn"
            aria-pressed={activeMode === 'system'}
            onClick={() => selectThemeMode('system')}
          >
            <Monitor size={14} aria-hidden="true" />
            <span>{zh ? '跟随系统' : 'System'}</span>
          </button>
        </div>
      </div>
      <div className="mac-appearance-row">
        <label htmlFor={opacityId}>{zh ? '玻璃不透明度' : 'Glass opacity'}</label>
        <div className="mac-opacity-control">
          <input
            id={opacityId}
            type="range"
            min={WORKSPACE_GLASS_MIN}
            max={WORKSPACE_GLASS_MAX}
            value={appearance.opacity}
            disabled={appearance.solid}
            onChange={event => onChange({ opacity: Number(event.target.value) })}
          />
          <output htmlFor={opacityId}>{appearance.opacity}%</output>
        </div>
      </div>
      <label className="mac-appearance-row">
        <span>{zh ? '减少透明度' : 'Reduce transparency'}</span>
        <input
          type="checkbox"
          checked={appearance.solid}
          onChange={event => onChange({ solid: event.target.checked })}
        />
      </label>
    </div>
  )
}
