'use client'

import { useState } from 'react'
import { Language } from '@/lib/i18n'
import { SCORING_CRITERIA, getScoringExplanation } from '@/lib/practiceEnhancement'
import MarkdownRenderer from './MarkdownRenderer'
import AppIcon, { AppIconName, AppIconTone } from './AppIcon'

interface Props {
  lang: Language
  mode?: 'teaching' | 'qa'
  compact?: boolean
  embedded?: boolean
}

interface QALevel {
  range: [number, number]
  label: { zh: string; en: string }
  description: { zh: string; en: string }
}

const QA_SCORE_LEVELS: QALevel[] = [
  {
    range: [85, 100],
    label: { zh: '深刻透彻', en: 'Insightful & Thorough' },
    description: {
      zh: '直击角色追问的核心，论证严谨，能结合具体例子或边界条件说清道理',
      en: 'Directly resolves the persona’s challenge with clear reasoning, concrete examples, and boundary conditions'
    }
  },
  {
    range: [70, 84],
    label: { zh: '准确完整', en: 'Accurate & Complete' },
    description: {
      zh: '准确回应问题并覆盖主要依据，表达清晰自然，无明显逻辑漏洞',
      en: 'Accurately addresses the question with key supporting points and clear logic'
    }
  },
  {
    range: [60, 69],
    label: { zh: '基本及格', en: 'Passing' },
    description: {
      zh: '核心方向正确且达到通过门槛，但例子、论证或细节仍可进一步充实',
      en: 'Core idea is right and meets the passing bar, though examples or details can be richer'
    }
  },
  {
    range: [40, 59],
    label: { zh: '存在缺漏（未通过）', en: 'Incomplete (Not Passed)' },
    description: {
      zh: '回答偏浅、遗漏关键前提或未能正面回应角色质疑，建议结合 AI 点评修改重答',
      en: 'Misses key premises or does not fully answer the persona’s challenge; revise using AI feedback'
    }
  },
  {
    range: [0, 39],
    label: { zh: '偏题或错误（未通过）', en: 'Off-topic or Incorrect (Not Passed)' },
    description: {
      zh: '与核心概念存在明显偏差或过于简略，建议回看原文与教学复述后重新作答',
      en: 'Misunderstands the concept or is too brief; review the source and try again'
    }
  }
]

function getQAScoringExplanation(lang: Language): string {
  if (lang === 'zh') {
    return `## 角色问答评分标准

### 综合评分规则
- **评分方式**: 每道角色问题独立进行单维度综合评分（0–100 分）
- **及格线**: 单题 **≥ 60 分**即通过，全部问题通过即完成本轮问答
- **未通过处理**: 单题 **< 60 分**时保留历史记录并给出 AI 改进建议，仅需重答未通过的题目
- **字数建议**: 建议每题作答 **≥ 50 字**，说明观点、依据与具体例子

### 分数段说明
- **85–100 分 深刻透彻**: 直击角色追问的核心，论证严谨并能举例或说明适用边界
- **70–84 分 准确完整**: 准确回应问题、逻辑清晰，覆盖关键依据
- **60–69 分 基本及格**: 方向正确但细节偏薄，达到及格线
- **40–59 分 存在缺漏**: 遗漏关键前提或未正面回应质疑，需补充重答
- **0–39 分 偏题或错误**: 与书籍核心观点偏差明显或内容过少

### 高分建议
1. **先正面回应问题**: 针对该角色的视角直接回答其核心疑问
2. **用自己的话解释**: 避免照抄原文，结合生活例子或反例检验理解
3. **说明适用边界**: 面对质疑者或专家视角时，补充前提条件和局限性`
  }

  return `## Role-based Q&A Scoring Criteria

### Overall Rules
- **Scoring model**: Each persona question receives a holistic single score (0–100)
- **Passing bar**: **≥ 60** passes a question; passing all questions completes the session
- **Retry loop**: Questions scored **< 60** keep their attempt history and AI feedback so you only retry what failed
- **Length guidance**: Aim for **50+ characters** per answer with clear reasoning and examples

### Score Bands
- **85–100 Insightful & Thorough**: Directly resolves the question with rigorous reasoning, examples, and boundary conditions
- **70–84 Accurate & Complete**: Clearly addresses the prompt with solid supporting points
- **60–69 Passing**: Right direction and passes the bar, with room to deepen details
- **40–59 Incomplete**: Misses key premises or leaves the challenge unresolved
- **0–39 Off-topic or Incorrect**: Significant misunderstanding or too brief

### Tips
1. **Answer the persona directly**: Address the exact angle the persona is questioning
2. **Explain in your own words**: Use concrete examples or counterexamples instead of copying text
3. **State assumptions & limits**: Especially for critical or expert personas`
}

function getLevelBadgeClass(upperBound: number): string {
  if (upperBound >= 85) {
    return 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)] border border-[var(--status-success-border)]'
  }
  if (upperBound >= 70) {
    return 'bg-[var(--accent)] text-[var(--mac-on-accent)] border border-transparent'
  }
  if (upperBound >= 50) {
    return 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] border border-[var(--status-warning-border)]'
  }
  return 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] border border-[var(--status-danger-border)]'
}

function getLevelCardClass(upperBound: number): string {
  if (upperBound >= 85) {
    return 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
  }
  if (upperBound >= 70) {
    return 'border-[var(--accent)]/30 bg-[var(--accent)]/8'
  }
  if (upperBound >= 50) {
    return 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)]'
  }
  return 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
}

export default function ScoringCriteriaDisplay({ lang, mode = 'teaching', compact = false, embedded = false }: Props) {
  const [expandedDimension, setExpandedDimension] = useState<string | null>(null)
  const [showFullGuide, setShowFullGuide] = useState(false)

  const dimensionIcon = (dimension: string): { name: AppIconName; tone: AppIconTone } => {
    if (dimension === 'accuracy') return { name: 'target', tone: 'blue' }
    if (dimension === 'completeness') return { name: 'note', tone: 'green' }
    return { name: 'message', tone: 'violet' }
  }

  if (mode === 'qa') {
    if (compact) {
      return (
        <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="flex items-center gap-2 font-semibold text-sm">
              <AppIcon name="chart" tone="blue" size={16} />
              {lang === 'zh' ? '角色问答评分标准' : 'Q&A Scoring Criteria'}
            </h4>
            <button
              type="button"
              onClick={() => setShowFullGuide(!showFullGuide)}
              className="text-xs text-[var(--accent)] hover:underline"
            >
              {showFullGuide ? (lang === 'zh' ? '收起' : 'Hide') : (lang === 'zh' ? '查看详情' : 'View Details')}
            </button>
          </div>

          {!showFullGuide ? (
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-2 text-center">
                <div className="font-semibold text-[var(--status-success-fg)]">≥ 60 {lang === 'zh' ? '分' : 'pts'}</div>
                <div className="mt-1 text-[var(--text-secondary)]">{lang === 'zh' ? '单题及格' : 'Pass'}</div>
              </div>
              <div className="rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-2 text-center">
                <div className="font-semibold text-[var(--status-warning-fg)]">&lt; 60 {lang === 'zh' ? '分' : 'pts'}</div>
                <div className="mt-1 text-[var(--text-secondary)]">{lang === 'zh' ? '重答该题' : 'Revise'}</div>
              </div>
              <div className="rounded-lg bg-[var(--bg-card)] p-2 text-center">
                <div className="font-semibold text-[var(--accent)]">≥ 50 {lang === 'zh' ? '字' : 'chars'}</div>
                <div className="mt-1 text-[var(--text-secondary)]">{lang === 'zh' ? '建议长度' : 'Suggested'}</div>
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              {QA_SCORE_LEVELS.map((level, idx) => (
                <div key={idx} className="flex items-start gap-2 rounded-lg bg-[var(--bg-card)] p-2.5">
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${getLevelBadgeClass(level.range[1])}`}>
                    {level.range[0]}-{level.range[1]}
                  </span>
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{level.label[lang]}</div>
                    <div className="text-[var(--text-secondary)]">{level.description[lang]}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )
    }

    return (
      <div className={embedded ? '' : 'card'}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="flex items-center gap-2 text-xl font-bold">
            <AppIcon name="chart" tone="blue" size={22} />
            {lang === 'zh' ? '角色问答评分标准' : 'Q&A Scoring Criteria'}
          </h3>
          <button
            type="button"
            onClick={() => setShowFullGuide(!showFullGuide)}
            className="text-sm text-[var(--accent)] hover:underline"
          >
            {showFullGuide ? (lang === 'zh' ? '收起完整指南' : 'Hide Full Guide') : (lang === 'zh' ? '查看完整指南' : 'View Full Guide')}
          </button>
        </div>

        {showFullGuide ? (
          <div className="prose prose-sm max-w-none">
            <MarkdownRenderer content={getQAScoringExplanation(lang)} lang={lang} />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
              <h4 className="flex items-center gap-2 font-semibold mb-3">
                <AppIcon name="target" tone="green" size={18} />
                {lang === 'zh' ? '单题综合通过标准' : 'Holistic Question Passing Standards'}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <div className="rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-3 text-center">
                  <div className="font-bold text-lg text-[var(--status-success-fg)]">≥ 60 {lang === 'zh' ? '分' : 'pts'}</div>
                  <div className="text-[var(--text-secondary)]">{lang === 'zh' ? '单题及格（全部通过即完成）' : 'Question pass (all must pass)'}</div>
                </div>
                <div className="rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3 text-center">
                  <div className="font-bold text-lg text-[var(--status-warning-fg)]">&lt; 60 {lang === 'zh' ? '分' : 'pts'}</div>
                  <div className="text-[var(--text-secondary)]">{lang === 'zh' ? '按 AI 点评修改重答该题' : 'Revise & retry with AI advice'}</div>
                </div>
                <div className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/10 p-3 text-center">
                  <div className="font-bold text-lg text-[var(--accent)]">≥ 50 {lang === 'zh' ? '字' : 'chars'}</div>
                  <div className="text-[var(--text-secondary)]">{lang === 'zh' ? '建议写清观点、依据与例子' : 'Minimum recommended detail'}</div>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {QA_SCORE_LEVELS.map((level, idx) => (
                <div key={idx} className={`rounded-lg border p-3 ${getLevelCardClass(level.range[1])}`}>
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`rounded px-2 py-0.5 text-xs font-medium ${getLevelBadgeClass(level.range[1])}`}>
                      {level.range[0]}-{level.range[1]}
                    </span>
                    <span className="font-medium text-[var(--text-primary)]">{level.label[lang]}</span>
                  </div>
                  <p className="text-sm text-[var(--text-secondary)]">{level.description[lang]}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  if (compact) {
    return (
      <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h4 className="flex items-center gap-2 font-semibold text-sm">
            <AppIcon name="chart" tone="blue" size={16} />
            {lang === 'zh' ? '评分标准' : 'Scoring Criteria'}
          </h4>
          <button
            type="button"
            onClick={() => setShowFullGuide(!showFullGuide)}
            className="text-xs text-[var(--accent)] hover:underline"
          >
            {showFullGuide ? (lang === 'zh' ? '收起' : 'Hide') : (lang === 'zh' ? '查看详情' : 'View Details')}
          </button>
        </div>

        {!showFullGuide ? (
          <div className="grid grid-cols-3 gap-2 text-xs">
            {(Object.keys(SCORING_CRITERIA) as Array<keyof typeof SCORING_CRITERIA>).map(dim => {
              const criteria = SCORING_CRITERIA[dim]
              return (
                <div key={dim} className="text-center p-2 bg-[var(--bg-card)] rounded-lg">
                  <div className="font-medium text-[var(--accent)]">{criteria.name[lang]}</div>
                  <div className="text-[var(--text-secondary)] mt-1">{criteria.description[lang]}</div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="space-y-3">
            {(Object.entries(SCORING_CRITERIA) as [string, typeof SCORING_CRITERIA[keyof typeof SCORING_CRITERIA]][]).map(([key, criteria]) => (
              <div key={key} className="bg-[var(--bg-card)] rounded-lg p-3">
                <div className="flex items-center justify-between mb-2">
                  <h5 className="font-medium">{criteria.name[lang]}</h5>
                  <span className="text-xs text-[var(--text-secondary)]">{criteria.description[lang]}</span>
                </div>
                <div className="space-y-1 text-xs">
                  {criteria.levels.map((level, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className={`shrink-0 px-1.5 py-0.5 rounded text-xs font-medium ${getLevelBadgeClass(level.range[1])}`}>
                        {level.range[0]}-{level.range[1]}
                      </span>
                      <span className="text-[var(--text-secondary)]">{level.label[lang]}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-start gap-2 mt-2 p-2 bg-[var(--accent)]/10 rounded text-xs text-[var(--accent)]">
                  <AppIcon name="lightbulb" tone="amber" size={14} />
                  <span>{criteria.tips[lang]}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className={embedded ? '' : 'card'}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="flex items-center gap-2 text-xl font-bold">
          <AppIcon name="chart" tone="blue" size={22} />
          {lang === 'zh' ? '评分标准' : 'Scoring Criteria'}
        </h3>
        <button
          type="button"
          onClick={() => setShowFullGuide(!showFullGuide)}
          className="text-sm text-[var(--accent)] hover:underline"
        >
          {showFullGuide ? (lang === 'zh' ? '收起完整指南' : 'Hide Full Guide') : (lang === 'zh' ? '查看完整指南' : 'View Full Guide')}
        </button>
      </div>

      {showFullGuide ? (
        <div className="prose prose-sm max-w-none">
          <MarkdownRenderer content={getScoringExplanation(lang)} lang={lang} />
        </div>
      ) : (
        <div className="space-y-4">
          {/* 及格规则 */}
          <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4 className="flex items-center gap-2 font-semibold">
                <AppIcon name="target" tone="green" size={18} />
                {lang === 'zh' ? '通过标准' : 'Passing Standards'}
              </h4>
              <span className="text-xs text-[var(--text-secondary)]">
                {lang === 'zh' ? '教学复述建议 ≥ 200 字' : 'Teaching retelling: 200+ chars recommended'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div className="rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-3 text-center">
                <div className="font-bold text-lg text-[var(--status-success-fg)]">
                  {lang === 'zh' ? '≥ 60 分' : '≥ 60'}
                </div>
                <div className="text-[var(--text-secondary)]">
                  {lang === 'zh' ? '综合及格' : 'Overall Pass'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3 text-center">
                <div className="font-bold text-base sm:text-lg text-[var(--status-warning-fg)]">
                  {lang === 'zh' ? '任一维度 < 50 分' : 'Any dim < 50'}
                </div>
                <div className="text-[var(--text-secondary)]">
                  {lang === 'zh' ? '综合 ≤ 60 分' : 'Overall ≤ 60'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-center">
                <div className="font-bold text-base sm:text-lg text-[var(--status-danger-fg)]">
                  {lang === 'zh' ? '任一维度 < 40 分' : 'Any dim < 40'}
                </div>
                <div className="text-[var(--text-secondary)]">
                  {lang === 'zh' ? '综合 ≤ 50 分' : 'Overall ≤ 50'}
                </div>
              </div>
            </div>
          </div>

          {/* 三维度展开卡片 */}
          <div className="space-y-3">
            {(Object.entries(SCORING_CRITERIA) as [string, typeof SCORING_CRITERIA[keyof typeof SCORING_CRITERIA]][]).map(([key, criteria]) => {
              const isExpanded = expandedDimension === key
              return (
                <div key={key} className="bg-[var(--bg-secondary)] rounded-xl overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedDimension(isExpanded ? null : key)}
                    className="w-full p-4 flex items-center justify-between hover:bg-[var(--bg-card)] transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <span className={`w-10 h-10 rounded-full flex items-center justify-center ${
                        criteria.dimension === 'accuracy'
                          ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                          : criteria.dimension === 'completeness'
                            ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                            : 'bg-[var(--accent-secondary)]/15 text-[var(--accent-secondary)]'
                      }`}>
                        <AppIcon {...dimensionIcon(criteria.dimension)} size={20} />
                      </span>
                      <div className="text-left">
                        <div className="font-semibold">{criteria.name[lang]}</div>
                        <div className="text-sm text-[var(--text-secondary)]">{criteria.description[lang]}</div>
                      </div>
                    </div>
                    <span className={`text-[var(--text-secondary)] transition-transform ${
                      isExpanded ? 'rotate-180' : ''
                    }`}>
                      <AppIcon name="chevronDown" size={18} />
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="p-4 pt-3 border-t border-[var(--border)] animate-fade-in">
                      {/* 分数等级 */}
                      <div className="space-y-2 mb-4">
                        {criteria.levels.map((level, idx) => (
                          <div
                            key={idx}
                            className={`p-3 rounded-lg border ${getLevelCardClass(level.range[1])}`}
                          >
                            <div className="flex items-center gap-2 mb-1">
                              <span className={`px-2 py-0.5 rounded text-xs font-medium ${getLevelBadgeClass(level.range[1])}`}>
                                {level.range[0]}-{level.range[1]}
                              </span>
                              <span className="font-medium text-[var(--text-primary)]">{level.label[lang]}</span>
                            </div>
                            <p className="text-sm text-[var(--text-secondary)]">{level.description[lang]}</p>
                            <p className="text-xs text-[var(--text-secondary)] mt-1 italic">
                              {lang === 'zh' ? '例如：' : 'e.g., '}{level.example[lang]}
                            </p>
                          </div>
                        ))}
                      </div>

                      {/* 提分建议 */}
                      <div className="bg-[var(--accent)]/10 border border-[var(--accent)]/30 rounded-lg p-3">
                        <div className="flex items-start gap-2">
                          <AppIcon name="lightbulb" tone="amber" size={18} />
                          <div>
                            <div className="font-medium text-[var(--accent)]">
                              {lang === 'zh' ? '提分建议' : 'Improvement Tips'}
                            </div>
                            <p className="text-sm text-[var(--text-secondary)] mt-1">{criteria.tips[lang]}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
