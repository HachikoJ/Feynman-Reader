/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react'
import ScoreTrendChart from '../ScoreTrendChart'
import type { ProgressRecord } from '@/lib/practiceEnhancement'

function progressRecord(id: string, overall: number, timestamp: number): ProgressRecord {
  return {
    id,
    bookId: 'book-1',
    type: 'teaching',
    timestamp,
    scores: {
      accuracy: overall,
      completeness: overall,
      clarity: overall,
      overall
    },
    passed: overall >= 60
  }
}

describe('ScoreTrendChart', () => {
  it('keeps score labels and markers outside the stretched SVG layer', () => {
    const { container } = render(
      <ScoreTrendChart
        records={[
          progressRecord('first', 83, 1),
          progressRecord('second', 82, 2)
        ]}
        lang="zh"
      />
    )

    const svg = container.querySelector('svg')
    const points = screen.getAllByTestId('score-point')
    const latestLabel = screen.getByTestId('latest-score-label')

    expect(svg).not.toBeNull()
    expect(svg?.querySelector('circle')).toBeNull()
    expect(svg?.querySelector('text')).toBeNull()
    expect(svg?.contains(latestLabel)).toBe(false)
    expect(points).toHaveLength(2)
    expect(points[0]).toHaveStyle({ left: '4%' })
    expect(points[1]).toHaveStyle({ left: '96%' })
    expect(latestLabel).toHaveTextContent('82')
    expect(screen.getByTestId('pass-threshold-line')).toBeInTheDocument()
  })

  it('handles 0-score attempts and single-point charts without NaN or duplicate labels', () => {
    const { container } = render(
      <ScoreTrendChart
        records={[
          {
            id: 'qa-zero',
            bookId: 'book-1',
            type: 'qa',
            timestamp: 1,
            scores: { overall: 0 },
            passed: false
          }
        ]}
        lang="zh"
      />
    )

    expect(screen.getAllByTestId('score-point')).toHaveLength(1)
    expect(screen.getByTestId('latest-score-label')).toHaveTextContent('0')
    expect(screen.getAllByText('第1次')).toHaveLength(1)
    expect(screen.getByTestId('score-trend-plot').querySelectorAll('svg path')).toHaveLength(0)
    expect(container.textContent).not.toContain('NaN')
  })

  it('omits 3-dimension sub-score breakdown for Q&A records without sub-scores', () => {
    render(
      <ScoreTrendChart
        records={[
          { id: 'qa-1', bookId: 'book-1', type: 'qa', timestamp: 1, scores: { overall: 50 }, passed: false },
          { id: 'qa-2', bookId: 'book-1', type: 'qa', timestamp: 2, scores: { overall: 80 }, passed: true }
        ]}
        lang="zh"
      />
    )

    expect(screen.queryByTitle('准确度')).not.toBeInTheDocument()
    expect(screen.queryByTitle('完整度')).not.toBeInTheDocument()
    expect(screen.queryByTitle('清晰度')).not.toBeInTheDocument()
    expect(screen.getByText('上升趋势')).toBeInTheDocument()
  })
})
