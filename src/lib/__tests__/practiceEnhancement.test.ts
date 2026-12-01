import { calculateScoreTrend, getRecommendedPersonas, type ProgressRecord } from '../practiceEnhancement'

function makeProgress(id: string, overall: number, timestamp: number): ProgressRecord {
  return {
    id,
    bookId: 'book-1',
    type: 'qa',
    timestamp,
    scores: { overall },
    passed: overall >= 60
  }
}

describe('score trend calculation', () => {
  it('includes valid 0-score attempts without producing NaN', () => {
    const allZero = calculateScoreTrend([
      makeProgress('a', 0, 1),
      makeProgress('b', 0, 2)
    ])
    expect(allZero.current).toBe(0)
    expect(allZero.best).toBe(0)
    expect(allZero.average).toBe(0)
    expect(Number.isNaN(allZero.average)).toBe(false)
    expect(allZero.trend).toBe('stable')

    const zeroToPass = calculateScoreTrend([
      makeProgress('a', 0, 1),
      makeProgress('b', 80, 2)
    ])
    expect(zeroToPass.current).toBe(80)
    expect(zeroToPass.average).toBe(40)
    expect(zeroToPass.trend).toBe('improving')
    expect(Number.isFinite(zeroToPass.improvement)).toBe(true)
  })

  it('aligns trend direction with improvement for fewer than 6 records', () => {
    const rising = calculateScoreTrend([
      makeProgress('a', 50, 1),
      makeProgress('b', 80, 2)
    ])
    expect(rising.improvement).toBeCloseTo(60)
    expect(rising.trend).toBe('improving')

    const falling = calculateScoreTrend([
      makeProgress('a', 80, 1),
      makeProgress('b', 50, 2)
    ])
    expect(falling.trend).toBe('declining')
  })
})

describe('recommended persona combinations', () => {
  it.each([undefined, 'beginner', 'balanced', 'challenging'] as const)(
    'returns three roles from three different categories for %s preference',
    preference => {
      const recommended = getRecommendedPersonas(preference)

      expect(recommended).toHaveLength(3)
      expect(new Set(recommended.map(persona => persona.category)).size).toBe(3)
      expect(new Set(recommended.map(persona => persona.id)).size).toBe(3)
    }
  )

  it('keeps simple recommendations away from critical personas', () => {
    const recommended = getRecommendedPersonas('beginner')

    expect(recommended.map(persona => persona.category).sort()).toEqual(['beginner', 'expert', 'peer'])
  })

  it('keeps challenging recommendations away from beginner personas', () => {
    const recommended = getRecommendedPersonas('challenging')

    expect(recommended.map(persona => persona.category).sort()).toEqual(['critical', 'expert', 'peer'])
    expect(recommended.some(persona => persona.id === 'elementary')).toBe(false)
  })

  it('does not keep the default recommendation fixed', () => {
    let calls = 0
    const randomSpy = jest.spyOn(Math, 'random').mockImplementation(() => {
      calls += 1
      return calls <= 6 ? 0 : 0.999999
    })

    const combinations = new Set([
      getRecommendedPersonas('balanced').map(persona => persona.id).join(','),
      getRecommendedPersonas('balanced').map(persona => persona.id).join(',')
    ])

    randomSpy.mockRestore()

    expect(combinations.size).toBe(2)
  })
})
