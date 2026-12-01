/** @jest-environment jsdom */

import 'openai/shims/node'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import DocumentUpload from '../DocumentUpload'
import { parseDocument } from '@/lib/document-parser'
import { addBook, flushPendingStoreWrites, getSettings, reloadBookFromPersistence } from '@/lib/store'

jest.mock('@/lib/document-parser', () => ({
  MAX_DOCUMENT_FILE_SIZE: 20 * 1024 * 1024,
  SUPPORTED_FILE_TYPES: ['.epub', '.txt'],
  SUPPORTED_FILE_TYPE_HINT: 'EPUB、TXT',
  UNSUPPORTED_BOOK_FORMATS: ['.djvu'],
  parseDocument: jest.fn()
}))
jest.mock('@/lib/store', () => ({
  addBook: jest.fn(), getSettings: jest.fn(), flushPendingStoreWrites: jest.fn(), reloadBookFromPersistence: jest.fn()
}))

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getSettings).mockReturnValue({ apiKey: '' } as ReturnType<typeof getSettings>)
  jest.mocked(parseDocument).mockResolvedValue({
    content: '第一章\n\n主动回忆有助于检验理解。', fileName: '学习之道.epub', fileType: 'epub', title: '学习之道',
    chapters: [{ title: '第一章', content: '主动回忆有助于检验理解。' }]
  })
  jest.mocked(flushPendingStoreWrites).mockResolvedValue(undefined)
  jest.mocked(reloadBookFromPersistence).mockResolvedValue(undefined)
})

it('shows parsed contents and source before saving, even without an AI key', async () => {
  const onBookAdded = jest.fn()
  const onClose = jest.fn()
  const book = { id: 'new-book', name: '学习之道' } as ReturnType<typeof addBook>
  jest.mocked(addBook).mockReturnValue(book)
  const view = render(<DocumentUpload lang="zh" onBookAdded={onBookAdded} onClose={onClose} />)
  const input = view.container.querySelector('input[type="file"]')!
  fireEvent.change(input, { target: { files: [new File(['source'], '学习之道.epub')] } })
  await screen.findByText('检查解析结果')
  expect(screen.getByText('目录预览')).toBeInTheDocument()
  expect(screen.getByText('第一章', { selector: 'li' })).toBeInTheDocument()
  expect(screen.getByText('正文预览 · 前 2,000 字符')).toBeInTheDocument()
  expect(screen.getByText(/主动回忆有助于检验理解/, { selector: 'pre' })).toBeInTheDocument()
  expect(onBookAdded).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '保存并阅读' }))
  await waitFor(() => expect(onBookAdded).toHaveBeenCalledWith(book))
  expect(flushPendingStoreWrites).toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('keeps the parsed source and form available when saving fails', async () => {
  jest.mocked(addBook).mockReturnValue({ id: 'new-book' } as ReturnType<typeof addBook>)
  jest.mocked(flushPendingStoreWrites).mockRejectedValue(new Error('write failed'))
  const onBookAdded = jest.fn()
  const view = render(<DocumentUpload lang="zh" onBookAdded={onBookAdded} onClose={jest.fn()} />)
  fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [new File(['source'], '学习之道.epub')] } })
  await screen.findByText('检查解析结果')
  fireEvent.click(screen.getByRole('button', { name: '保存并阅读' }))
  await screen.findByText('书籍保存失败，文件和填写内容仍保留，请稍后重试。')
  expect(screen.getByText(/主动回忆有助于检验理解/, { selector: 'pre' })).toBeInTheDocument()
  expect(onBookAdded).not.toHaveBeenCalled()
})

it('supports dragging and dropping a book file onto the upload dropzone', async () => {
  render(<DocumentUpload lang="zh" onBookAdded={jest.fn()} onClose={jest.fn()} />)
  const dropzone = screen.getByRole('button', { name: /点击或拖拽电子书/ })
  const file = new File(['source'], '学习之道.epub')
  fireEvent.drop(dropzone, { dataTransfer: { files: [file] } })
  await screen.findByText('检查解析结果')
  expect(parseDocument).toHaveBeenCalledWith(file)
})
