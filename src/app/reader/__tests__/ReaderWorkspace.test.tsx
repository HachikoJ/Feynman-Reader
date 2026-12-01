/** @jest-environment jsdom */

import { fireEvent, render, screen } from '@testing-library/react'
import type { Book } from '@/lib/store'

const mockBook: Book = {
  id: 'book-router', name: '路由测试书', description: '', status: 'reading', currentPhase: 0,
  bestScore: 0, createdAt: 1, updatedAt: 1, responses: {}, noteRecords: [], practiceRecords: [], qaPracticeRecords: []
}

jest.mock('@/lib/store', () => ({
  getBooks: () => [mockBook],
  getSettings: () => ({ apiKey: 'server-managed', aiProvider: 'tokendance', aiDataConsent: true, language: 'zh', theme: 'light', hideApiKeyAlert: true, quotes: [] }),
  initializeStore: jest.fn(() => Promise.resolve()),
  reloadBookFromPersistence: jest.fn(),
  subscribeToBooks: () => () => {}, subscribeToPersistenceErrors: () => () => {}
}))
jest.mock('@/components/Bookshelf', () => ({
  __esModule: true,
  default: ({ onSelectBook }: { onSelectBook: (book: Book, tab?: 'reader' | 'notes' | 'practice') => void }) => (
    <div>
      <button onClick={() => onSelectBook(mockBook, 'reader')}>打开原文</button>
      <button onClick={() => onSelectBook(mockBook, 'notes')}>打开笔记</button>
      <button onClick={() => onSelectBook(mockBook, 'practice')}>打开练习</button>
      <button onClick={() => onSelectBook(mockBook)}>普通打开</button>
    </div>
  )
}))
jest.mock('@/components/ReadingView', () => {
  const React = require('react') as typeof import('react')
  return {
    __esModule: true,
    default: function ReadingView({ onBack }: { onBack: () => void }) {
      const [initialRoute] = React.useState(() => ({ state: { ...window.history.state }, search: window.location.search }))
      return <><output data-testid="reading-initial-route">{JSON.stringify(initialRoute)}</output><button onClick={onBack}>返回书架</button></>
    }
  }
})
jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: (loader: { name: string }) => loader.name === 'loadReadingView' ? require('@/components/ReadingView').default : () => null
}))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('@/components/AuthGuard', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
  useAccountAccess: () => ({ hasSignedInAccount: true, userId: 'user-1', checking: false, user: { id: 'user-1' }, isAuthenticated: true })
}))
jest.mock('@/lib/accountClient', () => ({ isLocalAuthBypassEnabled: () => false, isWatchaOAuthEnabled: () => true, accountLoginHref: () => '/login' }))
jest.mock('@/lib/useServiceWorker', () => ({ useServiceWorker: () => {} }))
jest.mock('@/lib/startupPrompt', () => ({
  getActiveStartupPrompt: () => null, isAIConfigurationComplete: () => true,
  shouldShowOnboarding: () => false, shouldShowTokenDanceWelcome: () => false,
  shouldShowTokenDanceMigration: () => false, hasUserHistory: () => true
}))
jest.mock('@/components/Onboarding', () => ({ __esModule: true, default: () => null, ONBOARDING_COMPLETED_KEY: 'onboarding', ONBOARDING_VERSION: '7' }))
jest.mock('@/components/TokenDanceWelcome', () => ({ __esModule: true, default: () => null, TOKENDANCE_WELCOME_KEY: 'welcome', TOKENDANCE_WELCOME_VERSION: '2' }))
jest.mock('@/components/TokenDanceMigrationNotice', () => ({ __esModule: true, default: () => null, TOKENDANCE_MIGRATION_NOTICE_KEY: 'migration', TOKENDANCE_MIGRATION_NOTICE_VERSION: '1' }))
jest.mock('@/components/UndoRedoControls', () => ({ __esModule: true, default: () => null, useUndoRedoShortcuts: () => {} }))
jest.mock('@/components/BackToTop', () => ({ __esModule: true, default: () => null }))
jest.mock('@/components/AITaskStatus', () => ({ __esModule: true, default: () => null }))

import ReaderWorkspace from '../ReaderWorkspace'
import { reloadBookFromPersistence } from '@/lib/store'
import { READING_STEP_HISTORY_KEY } from '@/lib/appRoutes'

beforeEach(() => {
  jest.clearAllMocks()
  window.scrollTo = jest.fn()
  window.history.replaceState({}, '', '/')
  jest.mocked(reloadBookFromPersistence).mockResolvedValue(mockBook)
})

it.each([
  ['reader', '打开原文'], ['notes', '打开笔记'], ['practice', '打开练习']
])('prepares the %s route before mounting the reader', async (tab, label) => {
  render(<ReaderWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: label }))
  const captured = JSON.parse((await screen.findByTestId('reading-initial-route')).textContent!)
  expect(captured.state).toMatchObject({
    __feynmanReaderWorkspace: true, view: 'reading', bookId: mockBook.id,
    [READING_STEP_HISTORY_KEY]: true, readingBookId: mockBook.id, readingTab: tab
  })
  expect(new URLSearchParams(captured.search).get('view')).toBe('reading')
  expect(new URLSearchParams(captured.search).get('bookId')).toBe(mockBook.id)
})

it('keeps ordinary book opens independent of stale reading-tab state', async () => {
  window.history.replaceState({ [READING_STEP_HISTORY_KEY]: true, readingBookId: 'previous-book', readingTab: 'notes', readingPhase: 4 }, '', '/')
  render(<ReaderWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '普通打开' }))
  const captured = JSON.parse((await screen.findByTestId('reading-initial-route')).textContent!)
  expect(captured.state.bookId).toBe(mockBook.id)
  expect(captured.state).not.toHaveProperty('readingTab')
  expect(captured.state).not.toHaveProperty('readingBookId')
  expect(captured.state).not.toHaveProperty('readingPhase')
})

it('preserves the requested tab when retrying a failed book load', async () => {
  jest.mocked(reloadBookFromPersistence).mockRejectedValueOnce(new Error('临时网络错误'))
  render(<ReaderWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开原文' }))
  fireEvent.click(await screen.findByRole('button', { name: '重新读取' }))
  const captured = JSON.parse((await screen.findByTestId('reading-initial-route')).textContent!)
  expect(captured.state.readingTab).toBe('reader')
  expect(new URLSearchParams(captured.search).get('bookId')).toBe(mockBook.id)
})
