/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import InstantTooltip from '../InstantTooltip'

function renderAnchors() {
  render(
    <>
      <InstantTooltip />
      <button type="button" data-tip="即时提示">操作按钮</button>
      <button type="button" data-tip="第二个提示">第二个按钮</button>
    </>
  )
  return {
    anchor: screen.getByRole('button', { name: '操作按钮' }),
    second: screen.getByRole('button', { name: '第二个按钮' }),
  }
}

describe('InstantTooltip', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('shows the tooltip after a 350ms hover delay, binds aria-describedby, and swaps cleanly between anchors', () => {
    const { anchor, second } = renderAnchors()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(350)
    })

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent('即时提示')
    expect(tooltip.parentElement).toBe(document.body)
    expect(anchor).toHaveAttribute('aria-describedby', tooltip.id)

    fireEvent.pointerOver(second, { pointerType: 'mouse' })
    expect(screen.getByRole('tooltip')).toHaveTextContent('第二个提示')
    expect(second).toHaveAttribute('aria-describedby', tooltip.id)
    expect(anchor).not.toHaveAttribute('aria-describedby')
  })

  it('hides the tooltip when the pointer leaves the anchor or Escape is pressed', () => {
    const { anchor } = renderAnchors()

    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    act(() => {
      jest.advanceTimersByTime(350)
    })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.pointerOut(anchor, { pointerType: 'mouse', relatedTarget: document.body })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(anchor).not.toHaveAttribute('aria-describedby')

    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    act(() => {
      jest.advanceTimersByTime(350)
    })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('shows the tooltip immediately on keyboard focus', () => {
    const { anchor } = renderAnchors()

    act(() => anchor.focus())
    fireEvent.focusIn(anchor)

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent('即时提示')
    expect(anchor).toHaveAttribute('aria-describedby', tooltip.id)
  })

  it('keeps the tooltip hidden after a click until the pointer leaves and re-enters', () => {
    const { anchor } = renderAnchors()

    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    act(() => {
      jest.advanceTimersByTime(350)
    })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.pointerDown(anchor, { pointerType: 'mouse' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    act(() => {
      jest.advanceTimersByTime(350)
    })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.pointerOut(anchor, { pointerType: 'mouse', relatedTarget: document.body })
    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    act(() => {
      jest.advanceTimersByTime(350)
    })
    expect(screen.getByRole('tooltip')).toHaveTextContent('即时提示')
  })

  it('cancels a pending hover tooltip when the pointer leaves before 350ms', () => {
    const { anchor } = renderAnchors()

    fireEvent.pointerOver(anchor, { pointerType: 'mouse' })
    act(() => {
      jest.advanceTimersByTime(200)
    })
    fireEvent.pointerOut(anchor, { pointerType: 'mouse', relatedTarget: document.body })
    act(() => {
      jest.advanceTimersByTime(200)
    })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})
