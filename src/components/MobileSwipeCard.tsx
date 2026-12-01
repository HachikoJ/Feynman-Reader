'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import AppIcon, { AppIconName } from './AppIcon'

interface SwipeAction {
  icon: AppIconName
  label: string
  color: string
  onAction: () => void
}

interface Props {
  children: React.ReactNode
  leftAction?: SwipeAction
  rightAction?: SwipeAction
  onLongPress?: () => void
  className?: string
  disabled?: boolean
}

const ACTION_WIDTH = 92
const REVEAL_THRESHOLD = 46
const AXIS_LOCK_THRESHOLD = 6

export default function MobileSwipeCard({
  children,
  leftAction,
  rightAction,
  onLongPress,
  className = '',
  disabled = false
}: Props) {
  const cardRef = useRef<HTMLDivElement>(null)
  const startPoint = useRef<{ x: number; y: number } | null>(null)
  const startOffset = useRef(0)
  const gestureAxis = useRef<'x' | 'y' | null>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const moved = useRef(false)
  const [offset, setOffset] = useState(0)
  const [touchEnabled, setTouchEnabled] = useState(false)

  useEffect(() => {
    setTouchEnabled('ontouchstart' in window || navigator.maxTouchPoints > 0)
  }, [])

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current)
    longPressTimer.current = null
  }, [])

  const reset = useCallback(() => {
    setOffset(0)
    startPoint.current = null
    startOffset.current = 0
    gestureAxis.current = null
    moved.current = false
    clearLongPress()
  }, [clearLongPress])

  useEffect(() => {
    if (offset === 0) return

    const handleOutsideTap = (event: Event) => {
      if (cardRef.current && !cardRef.current.contains(event.target as Node)) {
        reset()
      }
    }

    document.addEventListener('pointerdown', handleOutsideTap, true)
    document.addEventListener('touchstart', handleOutsideTap, true)
    return () => {
      document.removeEventListener('pointerdown', handleOutsideTap, true)
      document.removeEventListener('touchstart', handleOutsideTap, true)
    }
  }, [offset, reset])

  useEffect(() => () => clearLongPress(), [clearLongPress])

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (disabled || !touchEnabled) return
    const touch = event.touches[0]
    startPoint.current = { x: touch.clientX, y: touch.clientY }
    startOffset.current = offset
    gestureAxis.current = null
    moved.current = false
    clearLongPress()
    if (onLongPress) {
      longPressTimer.current = setTimeout(() => {
        if (!moved.current) onLongPress()
      }, 550)
    }
  }

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (disabled || !startPoint.current) return
    const touch = event.touches[0]
    const deltaX = touch.clientX - startPoint.current.x
    const deltaY = touch.clientY - startPoint.current.y

    if (gestureAxis.current === null) {
      if (Math.abs(deltaX) <= AXIS_LOCK_THRESHOLD && Math.abs(deltaY) <= AXIS_LOCK_THRESHOLD) {
        return
      }
      gestureAxis.current = Math.abs(deltaY) >= Math.abs(deltaX) ? 'y' : 'x'
    }

    if (gestureAxis.current === 'y') {
      clearLongPress()
      return
    }

    moved.current = true
    clearLongPress()
    const min = rightAction ? -ACTION_WIDTH : 0
    const max = leftAction ? ACTION_WIDTH : 0
    setOffset(Math.max(min, Math.min(max, startOffset.current + deltaX)))
  }

  const handleTouchEnd = () => {
    clearLongPress()
    if (disabled) return reset()
    if (gestureAxis.current === 'x') {
      if (offset >= REVEAL_THRESHOLD && leftAction) setOffset(ACTION_WIDTH)
      else if (offset <= -REVEAL_THRESHOLD && rightAction) setOffset(-ACTION_WIDTH)
      else setOffset(0)
    }
    startPoint.current = null
    gestureAxis.current = null
  }

  const runAction = (action: SwipeAction) => {
    reset()
    action.onAction()
  }

  if (!touchEnabled || disabled || (!leftAction && !rightAction)) {
    return <div className={className}>{children}</div>
  }

  const leftVisible = offset > 0
  const rightVisible = offset < 0

  return (
    <div ref={cardRef} data-testid="mobile-swipe-card" className={`relative overflow-hidden rounded-lg ${className}`}>
      {leftAction && (
        <button
          type="button"
          onClick={() => runAction(leftAction)}
          aria-hidden={!leftVisible}
          tabIndex={leftVisible ? 0 : -1}
          className={`absolute inset-y-0 left-0 flex w-[92px] flex-col items-center justify-center gap-1 text-white transition-opacity duration-150 ${leftAction.color} ${
            leftVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          aria-label={leftAction.label}
        >
          <AppIcon name={leftAction.icon} size={20} />
          <span className="text-xs font-medium">{leftAction.label}</span>
        </button>
      )}
      {rightAction && (
        <button
          type="button"
          onClick={() => runAction(rightAction)}
          aria-hidden={!rightVisible}
          tabIndex={rightVisible ? 0 : -1}
          className={`absolute inset-y-0 right-0 flex w-[92px] flex-col items-center justify-center gap-1 text-white transition-opacity duration-150 ${rightAction.color} ${
            rightVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          aria-label={rightAction.label}
        >
          <AppIcon name={rightAction.icon} size={20} />
          <span className="text-xs font-medium">{rightAction.label}</span>
        </button>
      )}

      <div
        className="relative transition-transform duration-200 ease-out"
        style={{ transform: `translateX(${offset}px)`, touchAction: 'pan-y' }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={reset}
        onClickCapture={event => {
          if (offset !== 0) {
            event.preventDefault()
            event.stopPropagation()
            setOffset(0)
          }
        }}
      >
        {children}
      </div>
    </div>
  )
}
