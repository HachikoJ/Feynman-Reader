'use client'

import { useId, useRef, useState } from 'react'
import type { Book } from '@/lib/store'
import type { Language } from '@/lib/i18n'
import type { AssistantSource } from '@/lib/assistantSources'
import { createSelectionSource } from '@/lib/selectionSources'
import { openAssistantWithPrompt } from '@/lib/assistantEvents'
import { keepTaskDialogFocus, useTaskDialogFocus } from './useTaskDialogFocus'
import overlayStyles from './ReaderTaskOverlay.module.css'
import AppIcon from './AppIcon'

export interface QuickPracticeSelection {
  text: string
  source: AssistantSource
}

interface Props {
  book: Book
  lang: Language
  initialNoteId?: string
  selection?: QuickPracticeSelection
  onClose: () => void
}

export default function QuickPractice({ book, lang, initialNoteId, selection, onClose }: Props) {
  const zh = lang === 'zh'
  const id = useId()
  const notes = (book.noteRecords || []).filter(note => note.type === 'note' && (note.quote?.trim() || note.content.trim()))
  const [noteId, setNoteId] = useState(initialNoteId || notes[notes.length - 1]?.id || '')
  const [explanation, setExplanation] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const explanationRef = useRef<HTMLTextAreaElement>(null)
  const selectedNote = selection ? undefined : notes.find(note => note.id === noteId)
  const quote = selection?.text || selectedNote?.quote || ''
  const reviewingQuestion = selection?.source.kind === 'question'
  const personalNote = selectedNote && selectedNote.content !== selectedNote.quote ? selectedNote.content : ''

  useTaskDialogFocus(dialogRef, explanationRef)

  const continuePractice = () => {
    if (!explanation.trim()) return
    const source = selection?.source || createSelectionSource(
      selectedNote
        ? { kind: 'note', bookId: book.id, recordId: selectedNote.id }
        : { kind: 'book', bookId: book.id },
      selectedNote?.chapterTitle ? `${book.name} · ${selectedNote.chapterTitle}` : book.name,
      quote || personalNote
    )
    const systemInstruction = zh
      ? `请陪我完成一次围绕一个知识点的费曼练习。先根据我的讲述，指出一处已经讲清的内容和一处最值得检查的地方，再只问一个具体问题，等待我回答。后续每轮根据我的回答继续核对、提示和纠错。需要时请我举例或说明适用条件。引用时给出本轮可见的原文或划线依据，区分原文与个人笔记，资料不足时明确说明。等我尝试修正后，再总结本次修正和一个下次可以重新作答的问题。`
      : `Guide me through a Feynman practice session about one idea. Start by identifying one clear part of my explanation and one point worth checking, then ask one specific question and wait for my answer. Use each subsequent answer to verify, hint, and correct. Ask for an example or applicable conditions when useful. Cite the visible passage or highlight, distinguish source text from personal notes, and state when evidence is insufficient. After I attempt a correction, summarize what changed and one question I can answer again later.`
    const prompt = [
      source.kind === 'book' ? `${zh ? '书籍' : 'Book'} · ${book.name}` : '',
      quote ? `### ${reviewingQuestion ? (zh ? '复习问题' : 'Review question') : (zh ? '原文划线' : 'Source passage')}\n> ${quote.slice(0, 6_000).replace(/\n/g, '\n> ')}` : '',
      personalNote ? `### ${zh ? '个人笔记' : 'Personal note'}\n> ${personalNote.slice(0, 6_000).replace(/\n/g, '\n> ')}` : '',
      `### ${zh ? '我的理解' : 'My explanation'}\n${explanation.trim()}`
    ].filter(Boolean).join('\n\n')
    openAssistantWithPrompt(prompt, {
      bookId: book.id,
      source,
      practice: true,
      autoSend: true,
      systemInstruction
    })
    onClose()
  }

  return (
    <div className={`modal-overlay ${overlayStyles.backdrop}`} onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        className={`modal-content product-dialog ${overlayStyles.dialog}`}
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.stopPropagation()
            onClose()
          }
          keepTaskDialogFocus(event)
        }}
      >
        <div className="product-dialog-header">
          <div className="product-dialog-title">
            <span className="product-dialog-title-icon"><AppIcon name="graduation" size={19} /></span>
            <div>
              <h2 id={`${id}-title`}>{zh ? '讲清一个知识点' : 'Explain one idea'}</h2>
              <p id={`${id}-description`}>{zh ? '先用几句话讲讲你的理解，再让小助手追问。' : 'Explain it in a few sentences, then explore it with the assistant.'}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="icon-button min-h-11 min-w-11 shrink-0" aria-label={zh ? '关闭练习' : 'Close practice'}>
            <AppIcon name="close" size={20} />
          </button>
        </div>
        <div className="product-dialog-body space-y-4">
          <p className="break-words text-sm font-semibold">{book.name}</p>
          {!selection && notes.length > 0 && (
            <div>
              <label htmlFor={`${id}-note`} className="product-dialog-label">{zh ? '练习素材' : 'Practice material'}</label>
              <select id={`${id}-note`} value={noteId} onChange={event => setNoteId(event.target.value)} className="input-field min-h-11">
                {notes.map(note => (
                  <option key={note.id} value={note.id}>{`${note.chapterTitle ? `${note.chapterTitle} · ` : ''}${(note.quote || note.content).slice(0, 70)}`}</option>
                ))}
                <option value="">{zh ? '自己选一个知识点' : 'Choose my own idea'}</option>
              </select>
            </div>
          )}
          {quote && (
            <div className={overlayStyles.practiceSource}>
              <p className="mb-1 text-xs text-[var(--text-secondary)]">{reviewingQuestion ? (zh ? '复习问题' : 'Review question') : (zh ? '原文划线' : 'Source passage')}</p>
              <blockquote className="whitespace-pre-wrap border-l-2 border-[var(--accent)] pl-3 text-sm leading-6">{quote.slice(0, 6_000)}</blockquote>
            </div>
          )}
          {personalNote && (
            <div className={overlayStyles.practiceSource}>
              <p className="mb-1 text-xs text-[var(--text-secondary)]">{zh ? '个人笔记' : 'Personal note'}</p>
              <p className="whitespace-pre-wrap text-sm leading-6">{personalNote.slice(0, 6_000)}</p>
            </div>
          )}
          {(quote.length > 6_000 || personalNote.length > 6_000) && <p className="text-xs text-[var(--text-secondary)]">{zh ? '本次练习展示并带入每段素材的前 6,000 字符。' : 'This practice displays and includes the first 6,000 characters of each passage.'}</p>}
          <div>
            <label htmlFor={`${id}-explanation`} className="product-dialog-label">{zh ? '我的理解' : 'My explanation'}</label>
            <textarea
              ref={explanationRef}
              id={`${id}-explanation`}
              value={explanation}
              onChange={event => setExplanation(event.target.value)}
              maxLength={4_000}
              placeholder={zh ? '这个知识点讲的是……我想到的例子是……还有一点我没想清楚……' : 'This idea means… An example is… I am still unsure about…'}
              className="input-field min-h-32 resize-y leading-6"
            />
          </div>
          <p className="text-xs leading-5 text-[var(--text-secondary)]">{zh
            ? '点击后将在小助手中自动发起本次费曼追问，并保存为会话记录。AI 需自行配置 TokenDance，调用费用由你的 TokenDance 账户承担。'
            : 'Clicking continue will automatically start the Feynman coaching session in the assistant and save the conversation. Configure your own TokenDance key for AI use; charges apply to your TokenDance account.'}</p>
        </div>
        <div className="product-dialog-footer !grid grid-cols-2 sm:!flex">
          <button type="button" onClick={onClose} className="btn-secondary min-h-11 min-w-0 !px-2 text-sm !transition-colors sm:!px-3 sm:text-base">{zh ? '稍后练习' : 'Practice later'}</button>
          <button type="button" onClick={continuePractice} disabled={!explanation.trim()} className="btn-primary min-h-11 min-w-0 !px-2 text-sm !transition-colors disabled:opacity-50 sm:!px-3 sm:text-base">{zh ? '在小助手中继续' : 'Continue in assistant'}</button>
        </div>
      </div>
    </div>
  )
}
