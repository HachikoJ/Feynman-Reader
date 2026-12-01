/** @jest-environment jsdom */

import { fireEvent, render, screen, within } from '@testing-library/react'
import QuickPractice from '../QuickPractice'
import { ASSISTANT_OPEN_EVENT, type AssistantOpenRequest } from '@/lib/assistantEvents'
import { createSelectionSource } from '@/lib/selectionSources'
import type { Book } from '@/lib/store'

const book: Book = {
  id: 'book', name: '学习之道', status: 'reading', currentPhase: 0, bestScore: 0,
  responses: {}, practiceRecords: [], qaPracticeRecords: [], createdAt: 1, updatedAt: 1,
  noteRecords: [
    { id: 'old', type: 'note', quote: '相关关系需要进一步验证。', content: '不能直接推断因果。', chapterTitle: '第一章', source: 'import', createdAt: 1 },
    { id: 'latest', type: 'note', quote: '主动回忆有助于检验理解。', content: '合上书试着讲述。', chapterTitle: '第二章', source: 'reading', createdAt: 2 }
  ]
}

it('starts with the latest note and accepts a short explanation', () => {
  const listener = jest.fn()
  window.addEventListener(ASSISTANT_OPEN_EVENT, listener)
  const onClose = jest.fn()
  render(<QuickPractice book={book} lang="zh" onClose={onClose} />)
  expect(screen.getByLabelText('练习素材')).toHaveValue('latest')
  expect(screen.getByText('主动回忆有助于检验理解。')).toBeInTheDocument()
  expect(screen.getByText('合上书试着讲述。')).toBeInTheDocument()
  const button = screen.getByRole('button', { name: '在小助手中继续' })
  expect(button).toBeDisabled()
  fireEvent.change(screen.getByLabelText('我的理解'), { target: { value: '我理解为先不看答案，尝试自己解释。' } })
  expect(button).toBeEnabled()
  fireEvent.click(button)
  const request = (listener.mock.calls[0][0] as CustomEvent<AssistantOpenRequest>).detail
  expect(request).toMatchObject({
    bookId: book.id,
    source: { kind: 'note', recordId: 'latest' },
    practice: true,
    autoSend: true
  })
  expect(request.systemInstruction).toContain('再只问一个具体问题，等待我回答')
  expect(request.prompt).not.toContain('请陪我完成一次围绕一个知识点的费曼练习')
  expect(request.prompt).toContain('我理解为先不看答案，尝试自己解释。')
  expect(request.prompt).not.toContain('相关关系需要进一步验证')
  expect(onClose).toHaveBeenCalledTimes(1)
  window.removeEventListener(ASSISTANT_OPEN_EVENT, listener)
})

it('uses the explicitly chosen note and allows practice without a note', () => {
  render(<QuickPractice book={book} initialNoteId="old" lang="zh" onClose={jest.fn()} />)
  expect(screen.getByLabelText('练习素材')).toHaveValue('old')
  fireEvent.change(screen.getByLabelText('练习素材'), { target: { value: '' } })
  expect(screen.queryByText('相关关系需要进一步验证。')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('我的理解'), { target: { value: '   ' } })
  expect(screen.getByRole('button', { name: '在小助手中继续' })).toBeDisabled()
})

it('keeps an original selection independent of unrelated personal notes', () => {
  const source = createSelectionSource({ kind: 'original', bookId: book.id, offset: 10 }, '第三章', '练习适用条件。')
  const listener = jest.fn()
  window.addEventListener(ASSISTANT_OPEN_EVENT, listener)
  render(<QuickPractice book={book} lang="zh" selection={{ text: '练习适用条件。', source }} onClose={jest.fn()} />)
  expect(screen.queryByLabelText('练习素材')).not.toBeInTheDocument()
  expect(screen.queryByText('合上书试着讲述。')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('我的理解'), { target: { value: '需要说明什么情况下成立。' } })
  fireEvent.click(screen.getByRole('button', { name: '在小助手中继续' }))
  const request = (listener.mock.calls[0][0] as CustomEvent<AssistantOpenRequest>).detail
  expect(request.source).toEqual(source)
  expect(request.prompt).not.toContain('合上书试着讲述')
  window.removeEventListener(ASSISTANT_OPEN_EVENT, listener)
})

it('presents a review question before exposing previous answers', () => {
  const source = createSelectionSource({ kind: 'question', bookId: book.id, recordId: 'qa', questionIndex: 0 }, '复习', '如何检验因果关系？')
  render(<QuickPractice book={book} lang="zh" selection={{ text: '如何检验因果关系？', source }} onClose={jest.fn()} />)
  expect(screen.getByText('复习问题')).toBeInTheDocument()
  expect(screen.queryByText('原文划线')).not.toBeInTheDocument()
  expect(screen.queryByText('合上书试着讲述。')).not.toBeInTheDocument()
})

it('supports an empty notebook and states who pays for AI', () => {
  render(<QuickPractice book={{ ...book, noteRecords: [] }} lang="zh" onClose={jest.fn()} />)
  expect(screen.getByLabelText('我的理解')).toBeEnabled()
  expect(screen.getByText(/调用费用由你的 TokenDance 账户承担/)).toBeInTheDocument()
})

it('traps keyboard focus after the submit action becomes enabled and restores focus on close', () => {
  const trigger = document.createElement('button')
  document.body.appendChild(trigger)
  trigger.focus()
  const onClose = jest.fn()
  const view = render(<QuickPractice book={book} lang="en" onClose={onClose} />)
  const dialog = screen.getByRole('dialog')
  expect(screen.getByLabelText('My explanation')).toHaveFocus()
  fireEvent.change(screen.getByLabelText('My explanation'), { target: { value: 'My explanation' } })
  const submit = within(dialog).getByRole('button', { name: 'Continue in assistant' })
  submit.focus()
  fireEvent.keyDown(submit, { key: 'Tab' })
  expect(screen.getByRole('button', { name: 'Close practice' })).toHaveFocus()
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(trigger).toHaveFocus()
  trigger.remove()
})
