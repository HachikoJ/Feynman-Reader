/** @jest-environment jsdom */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Book, AppSettings } from '@/lib/store'
import type { AssistantSession } from '@/lib/assistantSessions'
import type { AssistantSource } from '@/lib/assistantSources'

jest.mock('@/lib/store', () => ({ addQuoteFromSelection: jest.fn(), flushPendingStoreWrites: jest.fn() }))
jest.mock('@/lib/assistantSessions', () => ({
  getAssistantSessions: jest.fn(), createAssistantSession: jest.fn(), appendAssistantMessage: jest.fn(),
  updateAssistantSession: jest.fn(), deleteAssistantSession: jest.fn(), createAssistantBranchSession: jest.fn(),
  addAssistantAttachment: jest.fn(), removeAssistantAttachment: jest.fn(), truncateAssistantMessages: jest.fn(),
  compactAssistantContext: jest.fn((messages: unknown[]) => ({ messages })),
  MAX_ASSISTANT_ATTACHMENT_CHARS: 12000
}))
jest.mock('@/lib/deepseek', () => ({
  createDeepSeekClient: jest.fn(() => Promise.resolve({})),
  requestDeepSeekCompletion: jest.fn(), withDeepSeekDefaults: (value: unknown) => value
}))
jest.mock('@/lib/document-parser', () => ({ parseDocument: jest.fn(), SUPPORTED_FILE_TYPES: ['.txt'] }))
jest.mock('@/lib/markdownExport', () => ({ downloadMarkdownAsWord: jest.fn() }))
jest.mock('@/lib/assistantLearningContext', () => ({
  buildFeynmanNudge: () => '复习提醒',
  buildAssistantLearningContextWithSources: jest.fn(() => ({ context: '', sources: [] }))
}))
jest.mock('@/lib/assistantMemory', () => ({
  getAssistantMemories: jest.fn(() => Promise.resolve([])), extractExplicitAssistantMemory: () => null,
  addAssistantMemory: jest.fn(), formatAssistantMemories: () => ''
}))
jest.mock('@/lib/accountClient', () => ({ isLocalAuthBypassEnabled: () => false, isWatchaOAuthEnabled: () => true }))
jest.mock('../AuthGuard', () => ({
  useAccountAccess: () => ({ isAuthenticated: true, hasSignedInAccount: true, requestLogin: jest.fn() })
}))
jest.mock('../MarkdownRenderer', () => ({ __esModule: true, default: ({ content }: { content: string }) => <div>{content}</div> }))
jest.mock('../AssistantMarkdownEditor', () => {
  const React = require('react') as typeof import('react')
  return {
    __esModule: true,
    default: React.forwardRef(function Editor(props: { value: string; onChange: (value: string) => void; ariaLabel: string }, ref) {
      React.useImperativeHandle(ref, () => ({ focus: () => {}, insertBookMention: () => {}, openBookMentions: () => {} }))
      return <textarea aria-label={props.ariaLabel} value={props.value} onChange={event => props.onChange(event.target.value)} />
    })
  }
})

import AssistantWorkspace from '../AssistantWorkspace'
import { ASSISTANT_TOGGLE_EVENT, requestAssistantOpen } from '@/lib/assistantEvents'
import * as sessionsApi from '@/lib/assistantSessions'
import * as ai from '@/lib/deepseek'

const settings: AppSettings = { apiKey: 'server-managed', aiProvider: 'tokendance', aiDataConsent: true, language: 'zh', theme: 'light', hideApiKeyAlert: true, quotes: [] }
const book: Book = {
  id: 'book-1', name: '目标书', author: '作者', description: '', status: 'reading', currentPhase: 0,
  bestScore: 0, createdAt: 1, updatedAt: 1, noteRecords: [], responses: {}, practiceRecords: [], qaPracticeRecords: []
}
const source: AssistantSource = { id: 'note:book-1:note-1', kind: 'note', bookId: book.id, recordId: 'note-1', title: '选中的笔记', label: '笔记', excerpt: '只有这条笔记是本轮依据' }
const previousSource: AssistantSource = { id: 'note:other:old-note', kind: 'note', bookId: 'other', recordId: 'old-note', title: '之前的笔记', label: '笔记', excerpt: '之前的上下文' }
const practicePrompt = '请陪我完成一次费曼练习。\n书籍 目标书\n原文划线\n这个工具可以读取 JSON 附件。\n个人笔记\n需要区分适用条件。\n我的理解\n请检查我的讲述'
let records: AssistantSession[]
let nextId: number

function makeSession(id: string, title: string): AssistantSession {
  return { id, title, createdAt: 1, updatedAt: 1, attachments: [], messages: [{ id: `${id}-nudge`, role: 'assistant', content: '复习提醒', createdAt: 1 }] }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  return { promise, resolve, reject }
}

async function openExistingDraft(withSource = true) {
  act(() => requestAssistantOpen({ prompt: '尚未发送的讲述', ...(withSource ? { source: previousSource } : { bookId: book.id }) }))
  await screen.findByRole('button', { name: '原会话' })
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('尚未发送的讲述')
}

function startPractice() {
  act(() => requestAssistantOpen({ practice: true, prompt: practicePrompt, source, bookId: book.id }))
}

beforeEach(() => {
  jest.clearAllMocks()
  nextId = 1
  records = [makeSession('old', '原会话'), makeSession('other', '另一会话')]
  HTMLElement.prototype.scrollIntoView = jest.fn()
  jest.mocked(sessionsApi.getAssistantSessions).mockImplementation(async () => records)
  jest.mocked(sessionsApi.createAssistantSession).mockImplementation(async input => {
    const created = { ...makeSession(`practice-${nextId++}`, input?.title || '新会话'), messages: [], ...(input?.bookId ? { bookId: input.bookId } : {}) }
    records = [created, ...records]
    return created
  })
  jest.mocked(sessionsApi.appendAssistantMessage).mockImplementation(async (id, message) => {
    const session = records.find(item => item.id === id)!
    const updated = { ...session, messages: [...session.messages, { id: `${id}-${session.messages.length}`, createdAt: 1, ...message }] }
    records = records.map(item => item.id === id ? updated : item)
    return updated
  })
  jest.mocked(sessionsApi.updateAssistantSession).mockImplementation(async (id, update) => {
    const session = { ...records.find(item => item.id === id)!, ...update }
    records = records.map(item => item.id === id ? session : item)
    return session
  })
  jest.mocked(ai.requestDeepSeekCompletion).mockResolvedValue({ choices: [{ message: { content: '请举一个例子。[R1]' } }] } as Awaited<ReturnType<typeof ai.requestDeepSeekCompletion>>)
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ context: '整本书记录', sources: [{ ...source, id: 'book:book-1', kind: 'book' }] }) })) as jest.Mock
})

it('handles a queued toolbar click as soon as the assistant subscribes', async () => {
  const onListening = jest.fn((listening: boolean) => {
    if (listening) window.dispatchEvent(new Event(ASSISTANT_TOGGLE_EVENT))
  })
  const { unmount } = render(<AssistantWorkspace
    lang="zh"
    settings={settings}
    books={[book]}
    onListening={onListening}
  />)

  expect(await screen.findByRole('dialog', { name: '费曼小助手' })).toBeVisible()
  unmount()
  expect(onListening.mock.calls).toEqual([[true], [false]])
})

it('contains keyboard focus and restores the shortcut that opened the assistant', async () => {
  render(<>
    <button type="button" onClick={() => requestAssistantOpen({ prompt: '请解释这一段' })}>打开助读</button>
    <AssistantWorkspace lang="zh" settings={settings} books={[book]} />
  </>)
  const trigger = screen.getByRole('button', { name: '打开助读' })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: '费曼小助手' })
  await waitFor(() => expect(dialog).toHaveFocus())
  const send = screen.getByRole('button', { name: '发送消息' })
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
  expect(send).toHaveFocus()
  fireEvent.keyDown(send, { key: 'Tab' })
  const minimize = screen.getByRole('button', { name: '收起助手' })
  expect(minimize).toHaveFocus()
  fireEvent.keyDown(minimize, { key: 'Escape' })
  expect(dialog).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it('opens a separate practice session and restores the previous draft and selected source', async () => {
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  await openExistingDraft()
  startPractice()
  await screen.findByRole('button', { name: '费曼练习 · 目标书' })
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue(practicePrompt)
  expect(screen.getByText('已带入选中内容：选中的笔记')).toBeInTheDocument()
  expect(sessionsApi.createAssistantSession).toHaveBeenCalledWith({ title: '费曼练习 · 目标书', bookId: book.id })
  fireEvent.click(screen.getByRole('button', { name: '返回之前的草稿' }))
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('尚未发送的讲述')
  expect(screen.getByText('已带入选中内容：之前的笔记')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '费曼练习 · 目标书' }))
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue(practicePrompt)
})

it('restores a draft with an explicitly selected book id', async () => {
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  await openExistingDraft(false)
  startPractice()
  fireEvent.click(await screen.findByRole('button', { name: '返回之前的草稿' }))
  expect(screen.getByText('本次将只使用书籍《目标书》作答')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/account/context/', expect.objectContaining({ body: JSON.stringify({ query: '尚未发送的讲述', bookId: book.id }) })))
})

it('keeps selected-source practice scoped across turns despite book-name metadata', async () => {
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  startPractice()
  await screen.findByRole('button', { name: '费曼练习 · 目标书' })
  expect(screen.getByText('本次将只使用用户选中内容“选中的笔记”作答')).toBeInTheDocument()
  expect(screen.queryByText(/引用的附件当前不可用/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  await waitFor(() => expect(ai.requestDeepSeekCompletion).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled())
  expect(fetch).not.toHaveBeenCalled()
  expect(sessionsApi.appendAssistantMessage).toHaveBeenCalledWith('practice-1', expect.objectContaining({ role: 'user', sources: [source] }))
  fireEvent.change(screen.getByRole('textbox', { name: '输入消息' }), { target: { value: '我的例子是这样' } })
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  await waitFor(() => expect(ai.requestDeepSeekCompletion).toHaveBeenCalledTimes(2))
  expect(fetch).not.toHaveBeenCalled()
  const secondRequest = jest.mocked(ai.requestDeepSeekCompletion).mock.calls[1][1]
  expect(JSON.stringify(secondRequest)).toContain('只有这条笔记是本轮依据')
})

it('allows a freely chosen idea to use the referenced book context', async () => {
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  act(() => requestAssistantOpen({ practice: true, prompt: '讲讲我自己选的知识点', source: { ...source, id: 'book:book-1', kind: 'book' }, bookId: book.id }))
  await screen.findByRole('button', { name: '费曼练习 · 目标书' })
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/account/context/', expect.objectContaining({ body: expect.stringContaining('"bookId":"book-1"') })))
})

it('restores the selected-source boundary when a saved practice conversation is reopened', async () => {
  records = [{ ...makeSession('saved', '保存的练习'), bookId: book.id, messages: [{ id: 'saved-user', role: 'user', content: practicePrompt, sources: [source], createdAt: 1 }] }]
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  act(() => requestAssistantOpen({ prompt: '我重新解释目标书里的这个概念' }))
  await screen.findByRole('button', { name: '保存的练习' })
  expect(screen.getByText('本次将只使用用户选中内容“选中的笔记”作答')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  await waitFor(() => expect(ai.requestDeepSeekCompletion).toHaveBeenCalledTimes(1))
  expect(fetch).not.toHaveBeenCalled()
})

it('does not erase a draft typed in another session while an earlier send finishes', async () => {
  const append = deferred<AssistantSession>()
  jest.mocked(sessionsApi.appendAssistantMessage).mockReturnValueOnce(append.promise)
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  await openExistingDraft()
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  fireEvent.click(screen.getByRole('button', { name: '另一会话' }))
  fireEvent.change(screen.getByRole('textbox', { name: '输入消息' }), { target: { value: '另一会话的新草稿' } })
  await act(async () => append.resolve(records[0]))
  await waitFor(() => expect(ai.requestDeepSeekCompletion).toHaveBeenCalledTimes(1))
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('另一会话的新草稿')
  expect(screen.getByRole('combobox', { name: '选择会话' })).toHaveValue('other')
})

it('keeps both drafts when practice creation fails and can be retried', async () => {
  jest.mocked(sessionsApi.createAssistantSession).mockRejectedValueOnce(new Error('network failed'))
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  await openExistingDraft()
  startPractice()
  const retry = await screen.findByRole('button', { name: '重试打开练习' })
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('尚未发送的讲述')
  fireEvent.click(retry)
  await screen.findByRole('button', { name: '费曼练习 · 目标书' })
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue(practicePrompt)
  fireEvent.click(screen.getByRole('button', { name: '返回之前的草稿' }))
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('尚未发送的讲述')
})

it('ignores an older session-list response after the practice session opens', async () => {
  const load = deferred<AssistantSession[]>()
  const staleSessions = [...records]
  jest.mocked(sessionsApi.getAssistantSessions).mockReturnValueOnce(load.promise)
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  startPractice()
  await screen.findByRole('button', { name: '费曼练习 · 目标书' })
  await act(async () => load.resolve(staleSessions))
  expect(screen.getByRole('combobox', { name: '选择会话' })).toHaveValue('practice-1')
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue(practicePrompt)
})

it('keeps a later user-selected session active when practice creation finishes', async () => {
  const creation = deferred<AssistantSession>()
  jest.mocked(sessionsApi.createAssistantSession).mockReturnValueOnce(creation.promise)
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  await openExistingDraft()
  startPractice()
  fireEvent.click(screen.getByRole('button', { name: '另一会话' }))
  fireEvent.change(screen.getByRole('textbox', { name: '输入消息' }), { target: { value: '后来输入的草稿' } })
  await act(async () => creation.resolve({ ...makeSession('late', '稍后完成的练习'), messages: [] }))
  expect(screen.getByRole('combobox', { name: '选择会话' })).toHaveValue('other')
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('后来输入的草稿')
  fireEvent.click(screen.getByRole('button', { name: '稍后完成的练习' }))
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue(practicePrompt)
})

it('keeps ordinary assistant-open requests in the active conversation', async () => {
  render(<AssistantWorkspace lang="zh" settings={settings} books={[book]} />)
  await openExistingDraft()
  act(() => requestAssistantOpen({ prompt: '普通的后续提问', source }))
  expect(sessionsApi.createAssistantSession).not.toHaveBeenCalled()
  expect(screen.getByRole('combobox', { name: '选择会话' })).toHaveValue('old')
  expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('普通的后续提问')
})
