const READER_FONT_SIZE_KEY = 'feynman-reader-font-size'
export const DEFAULT_READER_FONT_SIZE = 17
export const MIN_READER_FONT_SIZE = 15
export const MAX_READER_FONT_SIZE = 28

export function clampReaderFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_READER_FONT_SIZE
  return Math.min(MAX_READER_FONT_SIZE, Math.max(MIN_READER_FONT_SIZE, Math.round(value)))
}

export function readReaderFontSize(): number {
  if (typeof window === 'undefined') return DEFAULT_READER_FONT_SIZE
  try {
    const stored = window.localStorage.getItem(READER_FONT_SIZE_KEY)
    return stored === null ? DEFAULT_READER_FONT_SIZE : clampReaderFontSize(Number(stored))
  } catch {
    return DEFAULT_READER_FONT_SIZE
  }
}

export function storeReaderFontSize(value: number): boolean {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage.setItem(READER_FONT_SIZE_KEY, String(clampReaderFontSize(value)))
    return true
  } catch {
    return false
  }
}
