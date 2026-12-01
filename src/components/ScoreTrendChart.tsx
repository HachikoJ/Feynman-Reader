'use client'

import { useMemo } from 'react'
import { Language } from '@/lib/i18n'
import { calculateScoreTrend, getTrendDescription, ProgressRecord } from '@/lib/practiceEnhancement'
import AppIcon, { AppIconName, AppIconTone } from './AppIcon'

interface Props {
  records: ProgressRecord[]
  lang: Language
  compact?: boolean
  embedded?: boolean
}

const PASSING_SCORE = 60

export default function ScoreTrendChart({ records, lang, compact = false, embedded = false }: Props) {
  const trend = useMemo(() => calculateScoreTrend(records), [records])

  const scores = useMemo(
    () =>
      records
        .map(r => r.scores?.overall)
        .filter((s): s is number => typeof s === 'number' && Number.isFinite(s)),
    [records]
  )

  if (records.length === 0 || scores.length === 0) {
    return (
      <div className={`bg-[var(--bg-secondary)] rounded-xl p-4 text-center ${compact || embedded ? '' : 'card'}`}>
        <AppIcon name="chart" tone="blue" size={36} className="mx-auto mb-2" />
        <p className="text-[var(--text-secondary)]">
          {lang === 'zh' ? '暂无练习记录' : 'No practice records yet'}
        </p>
      </div>
    )
  }

  const maxScore = 100
  const minScore = Math.min(...scores, 0)
  const range = maxScore - minScore || 1

  // 计算图表尺寸
  const chartHeight = compact ? 80 : 150
  const chartXPadding = 4
  const chartTopPadding = 18
  const chartBottomPadding = 8
  const plotHeight = chartHeight - chartTopPadding - chartBottomPadding
  const chartBottom = chartHeight - chartBottomPadding

  const getPointX = (idx: number) => {
    if (scores.length === 1) return 50
    return chartXPadding + (idx / (scores.length - 1)) * (100 - chartXPadding * 2)
  }

  const getPointY = (score: number) => {
    return chartTopPadding + (1 - (score - minScore) / range) * plotHeight
  }

  // 生成 SVG 路径（仅在 2 个及以上数据点时绘制连线）
  const generatePath = () => {
    if (scores.length < 2) return ''

    const points = scores.map((score, idx) => {
      const x = getPointX(idx)
      const y = getPointY(score)
      return `${x},${y}`
    })

    return `M ${points.join(' L ')}`
  }

  // 生成填充区域
  const generateAreaPath = () => {
    const linePath = generatePath()
    if (!linePath) return ''
    return `${linePath} L ${getPointX(scores.length - 1)},${chartBottom} L ${getPointX(0)},${chartBottom} Z`
  }

  // 获取趋势颜色（与 trend.trend 及 improvement 保持一致）
  const getTrendColor = () => {
    if (trend.trend === 'improving' || trend.improvement > 20) return 'var(--status-success-fg)'
    if (trend.improvement > 0) return 'var(--accent)'
    if (trend.trend === 'declining' || trend.improvement < -10) return 'var(--status-danger-fg)'
    return 'var(--status-warning-fg)'
  }

  // 获取趋势图标
  const getTrendIcon = (): { name: AppIconName; tone: AppIconTone } => {
    if (trend.trend === 'improving' && trend.improvement > 20) return { name: 'rocket', tone: 'green' }
    if (trend.trend === 'improving' || trend.improvement > 0) return { name: 'trendUp', tone: 'blue' }
    if (trend.trend === 'declining' || trend.improvement < -10) return { name: 'trendDown', tone: 'red' }
    return { name: 'arrowRight', tone: 'amber' }
  }

  const trendColor = getTrendColor()
  const yAxisTicks = [100, PASSING_SCORE, 0]

  if (compact) {
    return (
      <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h4 className="flex items-center gap-2 font-semibold text-sm">
            <AppIcon name="chart" tone="blue" size={16} />
            {lang === 'zh' ? '进步追踪' : 'Progress'}
          </h4>
          <div className="flex items-center gap-1 text-sm">
            <AppIcon {...getTrendIcon()} size={16} />
            <span className={
              trend.trend === 'improving' || trend.improvement > 0
                ? 'text-[var(--status-success-fg)] font-semibold'
                : trend.trend === 'declining' || trend.improvement < -10
                  ? 'text-[var(--status-danger-fg)] font-semibold'
                  : 'font-semibold'
            }>
              {trend.current.toFixed(0)}
            </span>
            <span className="text-[var(--text-secondary)]">/ 100</span>
          </div>
        </div>

        {/* 紧凑型图表 */}
        <div className="flex items-end gap-1 h-12">
          {scores.map((score, idx) => {
            const rawHeight = ((score - minScore) / range) * 100
            const height = Math.max(rawHeight, 6)
            const isBest = score === trend.best && score > 0
            return (
              <div
                key={idx}
                className="flex-1 rounded-t transition-all hover:opacity-80"
                style={{
                  height: `${height}%`,
                  backgroundColor: isBest ? 'var(--status-success-fg)' : trendColor,
                  opacity: idx === scores.length - 1 ? 1 : 0.7
                }}
                title={lang === 'zh' ? `第 ${idx + 1} 次：${score} 分` : `#${idx + 1}: ${score}`}
              />
            )
          })}
        </div>

        <div className={`flex mt-2 text-xs text-[var(--text-secondary)] ${scores.length === 1 ? 'justify-center' : 'justify-between'}`}>
          {scores.length === 1 ? (
            <span>{lang === 'zh' ? '第1次' : '1st'}</span>
          ) : (
            <>
              <span>{lang === 'zh' ? '首次' : 'First'}</span>
              <span>{lang === 'zh' ? '最近' : 'Latest'}</span>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={embedded ? '' : 'card'}>
      <h3 className="flex items-center gap-2 text-xl font-bold mb-4">
        <AppIcon name="chart" tone="blue" size={22} />
        {lang === 'zh' ? '进步追踪' : 'Progress Tracking'}
      </h3>

      {/* 统计概览 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <div className="bg-[var(--bg-secondary)] rounded-lg p-3 text-center">
          <div className={`text-2xl font-bold ${
            trend.current >= PASSING_SCORE
              ? 'text-[var(--status-success-fg)]'
              : 'text-[var(--status-warning-fg)]'
          }`}>
            {trend.current.toFixed(0)}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {lang === 'zh' ? '当前得分' : 'Current'}
          </div>
        </div>
        <div className="bg-[var(--bg-secondary)] rounded-lg p-3 text-center">
          <div className="text-2xl font-bold text-[var(--accent)]">
            {trend.best.toFixed(0)}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {lang === 'zh' ? '最高得分' : 'Best'}
          </div>
        </div>
        <div className="bg-[var(--bg-secondary)] rounded-lg p-3 text-center">
          <div className="text-2xl font-bold">
            {trend.average.toFixed(1)}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {lang === 'zh' ? '平均得分' : 'Average'}
          </div>
        </div>
        <div className="bg-[var(--bg-secondary)] rounded-lg p-3 text-center">
          <div className="flex h-8 items-center justify-center">
            <AppIcon {...getTrendIcon()} size={24} />
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {trend.trend === 'improving' ? (lang === 'zh' ? '上升趋势' : 'Improving') :
             trend.trend === 'declining' ? (lang === 'zh' ? '下降趋势' : 'Declining') :
             (lang === 'zh' ? '保持稳定' : 'Stable')}
          </div>
        </div>
      </div>

      {/* 趋势图表 */}
      <div className="bg-[var(--bg-secondary)] rounded-xl p-4 mb-4">
        <div className="flex items-stretch gap-2">
          {/* Y 轴刻度（HTML 层，避免非等比缩放导致字体拉伸） */}
          <div
            className="relative w-8 shrink-0 select-none text-right text-[11px] leading-none"
            style={{ height: chartHeight }}
            aria-hidden="true"
          >
            {yAxisTicks.map(tick => (
              <span
                key={tick}
                className={`absolute right-0 -translate-y-1/2 tabular-nums ${
                  tick === PASSING_SCORE
                    ? 'font-semibold text-[var(--status-success-fg)]'
                    : 'text-[var(--text-secondary)]'
                }`}
                style={{ top: getPointY(tick) }}
              >
                {tick}
              </span>
            ))}
          </div>

          <div data-testid="score-trend-plot" className="relative min-w-0 flex-1" style={{ height: chartHeight }}>
            <svg
              viewBox={`0 0 100 ${chartHeight}`}
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full overflow-visible"
            >
              {/* 网格线 */}
              {[0, 25, 50, 75, 100].map(level => (
                <line
                  key={level}
                  x1={chartXPadding}
                  y1={getPointY(level)}
                  x2={100 - chartXPadding}
                  y2={getPointY(level)}
                  stroke="var(--border)"
                  strokeWidth="0.5"
                  strokeDasharray="4,4"
                  vectorEffect="non-scaling-stroke"
                />
              ))}

              {/* 60 分及格参考线 */}
              <line
                data-testid="pass-threshold-line"
                x1={chartXPadding}
                y1={getPointY(PASSING_SCORE)}
                x2={100 - chartXPadding}
                y2={getPointY(PASSING_SCORE)}
                stroke="var(--status-success-fg)"
                strokeWidth="1.25"
                strokeDasharray="5,4"
                opacity="0.7"
                vectorEffect="non-scaling-stroke"
              />

              {/* 填充区域（>=2 点） */}
              {scores.length >= 2 && (
                <path
                  d={generateAreaPath()}
                  fill={trendColor}
                  opacity="0.16"
                />
              )}

              {/* 趋势线（>=2 点） */}
              {scores.length >= 2 && (
                <path
                  d={generatePath()}
                  fill="none"
                  stroke={trendColor}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {/* Keep labels and markers outside the non-uniformly scaled SVG. */}
            {scores.map((score, idx) => {
              const x = getPointX(idx)
              const y = getPointY(score)
              const isLast = idx === scores.length - 1
              const isBest = score === trend.best && score > 0
              const markerSize = isLast ? 9 : isBest ? 7 : 5

              return (
                <div
                  key={idx}
                  data-testid="score-point"
                  className="pointer-events-none absolute"
                  style={{ left: `${x}%`, top: y, transform: 'translate(-50%, -50%)' }}
                >
                  {isLast && (
                    <span
                      data-testid="latest-score-label"
                      className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap text-sm font-bold leading-none text-[var(--text-primary)]"
                    >
                      {score}
                    </span>
                  )}
                  <span
                    className="block rounded-full"
                    style={{
                      width: markerSize,
                      height: markerSize,
                      backgroundColor: isBest ? 'var(--status-success-fg)' : isLast ? trendColor : 'var(--text-secondary)'
                    }}
                  />
                </div>
              )
            })}
          </div>
        </div>

        {/* X轴标签 */}
        <div className={`mt-2 pl-10 flex text-xs text-[var(--text-secondary)] ${scores.length === 1 ? 'justify-center' : 'justify-between'}`}>
          {scores.length === 1 ? (
            <span>{lang === 'zh' ? '第1次' : '1st'}</span>
          ) : (
            <>
              <span>{lang === 'zh' ? '第1次' : '1st'}</span>
              <span>{lang === 'zh' ? `第${scores.length}次` : `#${scores.length}`}</span>
            </>
          )}
        </div>
      </div>

      {/* 趋势描述 */}
      <div className={`rounded-lg p-4 border ${
        trend.trend === 'improving' || trend.improvement > 20
          ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
          : trend.improvement > 0
            ? 'border-[var(--accent)]/30 bg-[var(--accent)]/8'
            : trend.trend === 'declining' || trend.improvement < -10
              ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
              : 'border-[var(--border)] bg-[var(--bg-secondary)]'
      }`}>
        <div className="flex items-start gap-3">
          <AppIcon {...getTrendIcon()} size={20} />
          <pre className="text-sm whitespace-pre-wrap font-sans text-[var(--text-primary)]">
            {getTrendDescription(trend, lang)}
          </pre>
        </div>
      </div>

      {/* 练习记录列表 */}
      {records.length > 1 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-[var(--accent)]">
            <span className="inline-flex items-center gap-2">
              <AppIcon name="clipboard" tone="accent" size={16} />
              {lang === 'zh' ? '查看所有记录' : 'View all records'}
            </span>
          </summary>
          <div className="mt-3 space-y-2">
            {records.slice().reverse().map((record, idx) => {
              const overall = typeof record.scores?.overall === 'number' ? record.scores.overall : 0
              const hasDimensions =
                typeof record.scores?.accuracy === 'number' &&
                typeof record.scores?.completeness === 'number' &&
                typeof record.scores?.clarity === 'number'
              const isPassed = record.passed || overall >= PASSING_SCORE

              return (
                <div
                  key={record.id}
                  className="flex items-center justify-between bg-[var(--bg-secondary)] rounded-lg p-3"
                >
                  <div className="flex items-center gap-3">
                    <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                      isPassed
                        ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                        : 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                    }`}>
                      {records.length - idx}
                    </span>
                    <span className="text-sm text-[var(--text-secondary)]">
                      {new Date(record.timestamp).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-4">
                    {hasDimensions && record.scores && (
                      <div className="flex gap-3 text-sm">
                        <span className="inline-flex items-center gap-1" title={lang === 'zh' ? '准确度' : 'Accuracy'}>
                          <AppIcon name="target" tone="blue" size={14} /> {record.scores.accuracy}
                        </span>
                        <span className="inline-flex items-center gap-1" title={lang === 'zh' ? '完整度' : 'Completeness'}>
                          <AppIcon name="note" tone="green" size={14} /> {record.scores.completeness}
                        </span>
                        <span className="inline-flex items-center gap-1" title={lang === 'zh' ? '清晰度' : 'Clarity'}>
                          <AppIcon name="message" tone="violet" size={14} /> {record.scores.clarity}
                        </span>
                      </div>
                    )}
                    <div className={`font-bold ${overall >= PASSING_SCORE ? 'text-[var(--status-success-fg)]' : 'text-[var(--status-warning-fg)]'}`}>
                      {overall}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </details>
      )}
    </div>
  )
}
