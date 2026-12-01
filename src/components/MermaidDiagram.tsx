'use client'

import { Check, Copy } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Language } from '@/lib/i18n'
import { sanitizeHtml } from '@/lib/sanitizeHtml'

type MermaidSurfaceMode = 'light' | 'paper' | 'dark'

function resolveSurfaceMode(host: HTMLElement | null): MermaidSurfaceMode {
  if (typeof document === 'undefined') return 'light'
  const paperHost = host?.closest<HTMLElement>('[data-paper]')
  const paper = paperHost?.getAttribute('data-paper')
  if (paper === 'dark') return 'dark'
  if (paper === 'paper') return 'paper'
  if (paper === 'light') return 'light'
  const theme = document.documentElement.getAttribute('data-theme')
  return theme === 'dark' || theme === 'cyber' ? 'dark' : 'light'
}

function getMermaidThemeVariables(mode: MermaidSurfaceMode): Record<string, string | boolean> {
  if (mode === 'dark') {
    return {
      darkMode: true,
      background: '#1b2742',
      primaryColor: '#243354',
      primaryTextColor: '#edf2f7',
      primaryBorderColor: '#86a2ff',
      secondaryColor: '#162036',
      secondaryTextColor: '#edf2f7',
      secondaryBorderColor: '#4c6396',
      tertiaryColor: '#0f1626',
      tertiaryTextColor: '#edf2f7',
      lineColor: '#9fb4df',
      textColor: '#edf2f7',
      mainBkg: '#243354',
      nodeBorder: '#86a2ff',
      clusterBkg: '#162036',
      clusterBorder: '#3c507a',
      edgeLabelBackground: '#1b2742',
      actorBkg: '#243354',
      actorTextColor: '#edf2f7',
      actorBorder: '#86a2ff',
      signalColor: '#9fb4df',
      signalTextColor: '#edf2f7'
    }
  }
  if (mode === 'paper') {
    return {
      darkMode: false,
      background: '#f7f1e3',
      primaryColor: '#efe6d4',
      primaryTextColor: '#3a3226',
      primaryBorderColor: '#7c5d32',
      secondaryColor: '#e8dcc4',
      secondaryTextColor: '#3a3226',
      secondaryBorderColor: '#a3875b',
      tertiaryColor: '#f7f1e3',
      tertiaryTextColor: '#3a3226',
      lineColor: '#5c4b35',
      textColor: '#3a3226',
      mainBkg: '#efe6d4',
      nodeBorder: '#7c5d32',
      clusterBkg: '#efe6d4',
      clusterBorder: '#c4b191',
      edgeLabelBackground: '#f7f1e3'
    }
  }
  return {
    darkMode: false,
    background: '#ffffff',
    primaryColor: '#eef2fa',
    primaryTextColor: '#192440',
    primaryBorderColor: '#3459d9',
    secondaryColor: '#f6f8fd',
    secondaryTextColor: '#192440',
    secondaryBorderColor: '#8ea4e6',
    tertiaryColor: '#ffffff',
    tertiaryTextColor: '#192440',
    lineColor: '#4c5b7c',
    textColor: '#192440',
    mainBkg: '#eef2fa',
    nodeBorder: '#3459d9',
    clusterBkg: '#f6f8fd',
    clusterBorder: '#c8d4ee',
    edgeLabelBackground: '#ffffff'
  }
}

export default function MermaidDiagram({ source, lang = 'zh' }: { source: string; lang?: Language }) {
  const identifier = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const figureRef = useRef<HTMLElement>(null)
  const renderCountRef = useRef(0)
  const copyTimerRef = useRef<number | null>(null)
  const [surfaceMode, setSurfaceMode] = useState<MermaidSurfaceMode>('light')
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [svg, setSvg] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  const zh = lang === 'zh'

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
  }, [])

  useEffect(() => {
    const syncMode = () => setSurfaceMode(resolveSurfaceMode(figureRef.current))
    syncMode()
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return

    const observer = new MutationObserver(syncMode)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const paperHost = figureRef.current?.closest<HTMLElement>('[data-paper]')
    if (paperHost) {
      observer.observe(paperHost, { attributes: true, attributeFilter: ['data-paper'] })
    }
    return () => observer.disconnect()
  }, [])

  const copySource = async () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    try {
      await navigator.clipboard.writeText(source)
      setCopyState('copied')
    } catch {
      setCopyState('error')
    }
    copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 1600)
  }

  useEffect(() => {
    let active = true
    setState('loading')
    setSvg('')
    const attempt = ++renderCountRef.current
    void (async () => {
      try {
        const mermaidModule = await import('mermaid')
        const mermaid = mermaidModule.default
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          themeVariables: getMermaidThemeVariables(surfaceMode),
          flowchart: { htmlLabels: false, useMaxWidth: true }
        })
        const rendered = await mermaid.render(`feynman-mermaid-${identifier}-${attempt}`, source)
        if (!active) return
        setSvg(sanitizeHtml(rendered.svg, true))
        setState('ready')
      } catch {
        if (active) {
          setSvg('')
          setState('error')
        }
      }
    })()

    return () => {
      active = false
    }
  }, [identifier, source, surfaceMode])

  const copyAriaLabel = copyState === 'copied'
    ? (zh ? '已复制 Mermaid 源码' : 'Mermaid source copied')
    : copyState === 'error'
      ? (zh ? '复制 Mermaid 源码失败' : 'Failed to copy Mermaid source')
      : (zh ? '复制 Mermaid 源码' : 'Copy Mermaid source')
  const copyTip = zh ? '复制 Mermaid 源码' : 'Copy Mermaid source'
  const copyText = copyState === 'copied'
    ? (zh ? '已复制' : 'Copied')
    : copyState === 'error'
      ? (zh ? '失败' : 'Failed')
      : (zh ? '复制' : 'Copy')

  return (
    <figure ref={figureRef} className="markdown-mermaid-wrap" aria-label={zh ? 'Mermaid 图表' : 'Mermaid diagram'}>
      <div className="markdown-code-toolbar">
        <span>mermaid</span>
        <button
          type="button"
          className="markdown-code-copy"
          onClick={() => void copySource()}
          aria-label={copyAriaLabel}
          data-tip={copyTip}
        >
          {copyState === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <span>{copyText}</span>
        </button>
      </div>
      {state === 'loading' && (
        <div className="markdown-mermaid" aria-busy="true">
          <span className="markdown-mermaid-status">{zh ? '正在绘制图表...' : 'Rendering diagram...'}</span>
        </div>
      )}
      {state === 'ready' && <div className="markdown-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />}
      {state === 'error' && (
        <div className="markdown-mermaid-fallback">
          <p>{zh ? '图表语法暂时无法渲染，已保留 Mermaid 源码。' : 'Unable to render diagram syntax; Mermaid source is preserved below.'}</p>
          <pre><code>{source}</code></pre>
        </div>
      )}
      {state === 'ready' && (
        <details className="markdown-mermaid-source">
          <summary>{zh ? '查看 Mermaid 源码' : 'View Mermaid source'}</summary>
          <pre><code>{source}</code></pre>
        </details>
      )}
    </figure>
  )
}
