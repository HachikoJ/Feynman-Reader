'use client'

import { useId, useMemo, useState } from 'react'
import { Language } from '@/lib/i18n'
import MarkdownRenderer from './MarkdownRenderer'
import AppIcon from './AppIcon'
import SourceEvidence from './SourceEvidence'
import CopyContentButton from './CopyContentButton'
import type { AssistantSource } from '@/lib/assistantSources'

interface Props {
  content: string
  lang: Language
  documentContent?: string
  onExpandAll?: () => void
  onQuoteSelected?: (text: string) => Promise<void> | void
  selectionSource?: AssistantSource | ((text: string) => AssistantSource)
}

interface Section {
  title: string
  content: string
  isKeyPoint: boolean
}

export default function PhaseResult({ content, lang, documentContent, onExpandAll: _onExpandAll, onQuoteSelected, selectionSource }: Props) {
  const baseId = useId()

  const parseContent = (text: string): Section[] => {
    const sections: Section[] = []
    const lines = text.split('\n')
    let currentTitle = ''
    let currentContent: string[] = []

    for (const line of lines) {
      if (line.startsWith('## ')) {
        if (currentTitle) {
          sections.push({
            title: currentTitle,
            content: currentContent.join('\n').trim(),
            isKeyPoint: currentTitle.includes('核心要点') || currentTitle.toLowerCase().includes('key point')
          })
        }
        currentTitle = line.replace('## ', '').trim()
        currentContent = []
      } else {
        currentContent.push(line)
      }
    }

    if (currentTitle) {
      sections.push({
        title: currentTitle,
        content: currentContent.join('\n').trim(),
        isKeyPoint: currentTitle.includes('核心要点') || currentTitle.toLowerCase().includes('key point')
      })
    }

    if (sections.length === 0) {
      sections.push({
        title: lang === 'zh' ? '分析结果' : 'Analysis Result',
        content: text,
        isKeyPoint: false
      })
    }

    return sections
  }

  const sections = useMemo(() => parseContent(content), [content, lang])

  // 初始化：只展开核心要点
  const getInitialExpandedState = () => {
    const initial: Record<number, boolean> = {}
    sections.forEach((section, idx) => {
      initial[idx] = section.isKeyPoint
    })
    return initial
  }

  const [expandedSections, setExpandedSections] = useState<Record<number, boolean>>(getInitialExpandedState)

  const toggleSection = (idx: number) => {
    setExpandedSections(prev => ({ ...prev, [idx]: !prev[idx] }))
  }

  const expandAll = () => {
    const all: Record<number, boolean> = {}
    sections.forEach((_, idx) => { all[idx] = true })
    setExpandedSections(all)
  }

  const collapseAll = () => {
    const initial: Record<number, boolean> = {}
    sections.forEach((section, idx) => {
      initial[idx] = section.isKeyPoint
    })
    setExpandedSections(initial)
  }

  return (
    <div className="space-y-4">
      {sections.map((section, idx) => {
        const isExpanded = expandedSections[idx] ?? false
        const panelId = `${baseId}-section-${idx}`

        return (
          <div
            key={idx}
            className={`rounded-2xl overflow-hidden transition-all ${
              section.isKeyPoint
                ? 'border border-[var(--accent)]/25 bg-[var(--accent)]/8 shadow-sm shadow-[var(--accent)]/10'
                : 'bg-[var(--bg-secondary)] border border-[var(--border)]'
            }`}
          >
            <div className={`flex items-center gap-1 ${
              section.isKeyPoint ? 'hover:bg-[var(--accent)]/10' : 'hover:bg-[var(--border)]/30'
            }`}>
              <button
                type="button"
                onClick={() => toggleSection(idx)}
                aria-expanded={isExpanded}
                aria-controls={panelId}
                className="min-w-0 flex-1 flex items-center justify-between gap-3 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]/50"
              >
                <span className="min-w-0 flex items-center gap-3">
                  {section.isKeyPoint && (
                    <span className="flex shrink-0 items-center justify-center w-9 h-9 rounded-full bg-[var(--accent)] text-[var(--mac-on-accent)] text-lg shadow-sm shadow-[var(--accent)]/30">
                      <AppIcon name="lightbulb" size={19} />
                    </span>
                  )}
                  <span className={`min-w-0 font-semibold ${section.isKeyPoint ? 'text-[var(--accent)] text-lg' : 'text-[var(--text-primary)]'}`}>
                    {section.title}
                  </span>
                </span>
                <AppIcon name="chevronDown" tone="muted" size={17} className={`shrink-0 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
              </button>
              {isExpanded && (
                <div className="pr-2 shrink-0">
                  <CopyContentButton content={section.content} lang={lang} />
                </div>
              )}
            </div>

            {isExpanded && (
              <div id={panelId} className={`px-5 pb-5 ${section.isKeyPoint ? 'px-6' : ''}`}>
                {section.isKeyPoint && (
                  <div className="mb-4 h-px bg-[var(--accent)]/20" />
                )}
                <MarkdownRenderer
                  content={section.content}
                  className={section.isKeyPoint ? 'text-[var(--text-primary)]' : ''}
                  onQuoteSelected={onQuoteSelected}
                  selectionSource={selectionSource}
                  lang={lang}
                />
              </div>
            )}
          </div>
        )
      })}

      <SourceEvidence content={content} documentContent={documentContent} lang={lang} />

      {sections.length > 1 && (
        <div className="flex justify-center gap-4 pt-2">
          <button type="button" onClick={expandAll} className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--accent)]">
            <span className="inline-flex items-center gap-1.5"><AppIcon name="bookOpen" size={15} />{lang === 'zh' ? '展开全部' : 'Expand All'}</span>
          </button>
          <span className="text-[var(--border)]">|</span>
          <button type="button" onClick={collapseAll} className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--accent)]">
            <span className="inline-flex items-center gap-1.5"><AppIcon name="bookMarked" size={15} />{lang === 'zh' ? '收起全部' : 'Collapse All'}</span>
          </button>
        </div>
      )}
    </div>
  )
}
