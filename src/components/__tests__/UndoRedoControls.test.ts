/** @jest-environment jsdom */

import { createElement } from 'react'
import { render } from '@testing-library/react'
import { isEditableShortcutTarget, useUndoRedoShortcuts } from '../UndoRedoControls'
import { undoRedoManager } from '@/lib/undoRedo'

function ShortcutHarness() {
  useUndoRedoShortcuts('zh')
  return null
}

describe('undo and redo shortcut targets', () => {
  it('leaves text editing controls to the browser', () => {
    expect(isEditableShortcutTarget(document.createElement('input'))).toBe(true)
    expect(isEditableShortcutTarget(document.createElement('textarea'))).toBe(true)
    expect(isEditableShortcutTarget(document.createElement('select'))).toBe(true)

    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    document.body.appendChild(editable)
    expect(isEditableShortcutTarget(editable)).toBe(true)
  })

  it('allows application shortcuts outside editable controls', () => {
    expect(isEditableShortcutTarget(document.createElement('button'))).toBe(false)
    expect(isEditableShortcutTarget(document.body)).toBe(false)
    expect(isEditableShortcutTarget(null)).toBe(false)
  })

  it('ignores Cmd+Z and Cmd+Shift+Z when history is empty and handles Shift+Z uppercase redo', () => {
    const statusListener = jest.fn()
    const undoSpy = jest.spyOn(undoRedoManager, 'undo').mockResolvedValue(true)
    const redoSpy = jest.spyOn(undoRedoManager, 'redo').mockResolvedValue(true)
    const canUndoSpy = jest.spyOn(undoRedoManager, 'canUndo').mockReturnValue(false)
    const canRedoSpy = jest.spyOn(undoRedoManager, 'canRedo').mockReturnValue(false)

    window.addEventListener('undo-redo-status', statusListener)
    const { unmount } = render(createElement(ShortcutHarness))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', metaKey: true, shiftKey: true, cancelable: true }))
    expect(undoSpy).not.toHaveBeenCalled()
    expect(redoSpy).not.toHaveBeenCalled()
    expect(statusListener).not.toHaveBeenCalled()

    canRedoSpy.mockReturnValue(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', metaKey: true, shiftKey: true, cancelable: true }))
    expect(redoSpy).toHaveBeenCalledTimes(1)

    unmount()
    window.removeEventListener('undo-redo-status', statusListener)
    undoSpy.mockRestore()
    redoSpy.mockRestore()
    canUndoSpy.mockRestore()
    canRedoSpy.mockRestore()
  })
})
