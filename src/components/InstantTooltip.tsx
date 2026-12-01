'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right'

interface TooltipState {
  anchor: HTMLElement
  text: string
  preferredPlacement: TooltipPlacement
}

interface TooltipPosition {
  left: number
  top: number
  placement: TooltipPlacement
}

const VIEWPORT_PADDING = 8
const ANCHOR_GAP = 8
const HOVER_DELAY_MS = 350
const VALID_PLACEMENTS: TooltipPlacement[] = ['top', 'bottom', 'left', 'right']

function findTooltipTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-tip]')
}

function readTooltipText(target: HTMLElement): string {
  return target.dataset.tip?.trim() || ''
}

function readPreferredPlacement(target: HTMLElement): TooltipPlacement {
  const placement = target.dataset.tipPlacement
  return VALID_PLACEMENTS.includes(placement as TooltipPlacement)
    ? placement as TooltipPlacement
    : 'top'
}

function isKeyboardFocus(target: HTMLElement): boolean {
  try {
    return target.matches(':focus-visible')
  } catch {
    return true
  }
}

function fallbackPlacements(preferred: TooltipPlacement): TooltipPlacement[] {
  if (preferred === 'top' || preferred === 'bottom') {
    return preferred === 'top' ? ['top', 'bottom', 'right', 'left'] : ['bottom', 'top', 'right', 'left']
  }
  return preferred === 'left' ? ['left', 'right', 'top', 'bottom'] : ['right', 'left', 'top', 'bottom']
}

function calculatePosition(
  anchor: HTMLElement,
  preferredPlacement: TooltipPlacement,
  tooltipWidth: number,
  tooltipHeight: number
): TooltipPosition {
  const anchorRect = anchor.getBoundingClientRect()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const room = {
    top: anchorRect.top - ANCHOR_GAP - tooltipHeight,
    bottom: viewportHeight - anchorRect.bottom - ANCHOR_GAP - tooltipHeight,
    left: anchorRect.left - ANCHOR_GAP - tooltipWidth,
    right: viewportWidth - anchorRect.right - ANCHOR_GAP - tooltipWidth,
  }
  const placement = fallbackPlacements(preferredPlacement).find(candidate => room[candidate] >= VIEWPORT_PADDING)
    ?? preferredPlacement

  let left = anchorRect.left + anchorRect.width / 2 - tooltipWidth / 2
  let top = anchorRect.top - ANCHOR_GAP - tooltipHeight

  if (placement === 'bottom') {
    top = anchorRect.bottom + ANCHOR_GAP
  } else if (placement === 'left') {
    left = anchorRect.left - ANCHOR_GAP - tooltipWidth
    top = anchorRect.top + anchorRect.height / 2 - tooltipHeight / 2
  } else if (placement === 'right') {
    left = anchorRect.right + ANCHOR_GAP
    top = anchorRect.top + anchorRect.height / 2 - tooltipHeight / 2
  }

  const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - VIEWPORT_PADDING - tooltipWidth)
  const maxTop = Math.max(VIEWPORT_PADDING, viewportHeight - VIEWPORT_PADDING - tooltipHeight)

  return {
    left: Math.min(Math.max(VIEWPORT_PADDING, left), maxLeft),
    top: Math.min(Math.max(VIEWPORT_PADDING, top), maxTop),
    placement,
  }
}

export default function InstantTooltip() {
  const tooltipId = useId()
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const [position, setPosition] = useState<TooltipPosition | null>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const activeAnchorRef = useRef<HTMLElement | null>(null)
  const pendingAnchorRef = useRef<HTMLElement | null>(null)
  const suppressedAnchorRef = useRef<HTMLElement | null>(null)
  const hoverTimerRef = useRef<number | null>(null)

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    pendingAnchorRef.current = null
  }, [])

  const showTooltip = useCallback((anchor: HTMLElement) => {
    const text = readTooltipText(anchor)
    if (!text) return
    clearHoverTimer()
    activeAnchorRef.current = anchor
    setTooltip(current => {
      if (current?.anchor === anchor && current.text === text) return current
      return { anchor, text, preferredPlacement: readPreferredPlacement(anchor) }
    })
  }, [clearHoverTimer])

  const hideTooltip = useCallback(() => {
    clearHoverTimer()
    activeAnchorRef.current = null
    setTooltip(null)
    setPosition(null)
  }, [clearHoverTimer])

  useEffect(() => {
    const scheduleHoverTooltip = (target: HTMLElement) => {
      if (activeAnchorRef.current === target) return
      if (pendingAnchorRef.current === target) return
      clearHoverTimer()
      // If a tooltip is already visible on a sibling control, swap cleanly without extra wait.
      if (activeAnchorRef.current) {
        showTooltip(target)
        return
      }
      pendingAnchorRef.current = target
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null
        if (pendingAnchorRef.current !== target || !target.isConnected) return
        if (suppressedAnchorRef.current === target) return
        showTooltip(target)
      }, HOVER_DELAY_MS)
    }

    const handlePointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const target = findTooltipTarget(event.target)
      const suppressed = suppressedAnchorRef.current
      if (suppressed && suppressed !== target) suppressedAnchorRef.current = null
      if (!target) {
        if (activeAnchorRef.current || pendingAnchorRef.current) hideTooltip()
        return
      }
      if (target === suppressedAnchorRef.current) {
        if (activeAnchorRef.current === target || pendingAnchorRef.current === target) hideTooltip()
        return
      }
      scheduleHoverTooltip(target)
    }

    const handlePointerOut = (event: PointerEvent) => {
      const fromTarget = findTooltipTarget(event.target)
      const nextTarget = findTooltipTarget(event.relatedTarget)
      if (fromTarget && fromTarget === nextTarget) return
      if (!nextTarget) {
        if (suppressedAnchorRef.current && suppressedAnchorRef.current === fromTarget) {
          suppressedAnchorRef.current = null
        }
        hideTooltip()
      }
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = findTooltipTarget(event.target)
      if (target) suppressedAnchorRef.current = target
      if (activeAnchorRef.current || pendingAnchorRef.current) hideTooltip()
    }

    const handleFocusIn = (event: FocusEvent) => {
      const target = findTooltipTarget(event.target)
      if (target && isKeyboardFocus(target)) showTooltip(target)
    }

    const handleFocusOut = (event: FocusEvent) => {
      const target = findTooltipTarget(event.target)
      if (!target) return
      const relatedTarget = event.relatedTarget
      if (relatedTarget instanceof Node && target.contains(relatedTarget)) return
      hideTooltip()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideTooltip()
    }

    document.addEventListener('pointerover', handlePointerOver)
    document.addEventListener('pointerout', handlePointerOut)
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('focusin', handleFocusIn)
    document.addEventListener('focusout', handleFocusOut)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', hideTooltip)
    window.addEventListener('scroll', hideTooltip, true)

    return () => {
      clearHoverTimer()
      document.removeEventListener('pointerover', handlePointerOver)
      document.removeEventListener('pointerout', handlePointerOut)
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('focusin', handleFocusIn)
      document.removeEventListener('focusout', handleFocusOut)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', hideTooltip)
      window.removeEventListener('scroll', hideTooltip, true)
    }
  }, [clearHoverTimer, hideTooltip, showTooltip])

  // Bind aria-describedby to the active anchor while the tooltip is open.
  useEffect(() => {
    if (!tooltip) return
    const { anchor } = tooltip
    const previous = anchor.getAttribute('aria-describedby')
    const tokens = new Set((previous || '').split(/\s+/).filter(Boolean))
    tokens.add(tooltipId)
    anchor.setAttribute('aria-describedby', Array.from(tokens).join(' '))

    return () => {
      if (previous === null) anchor.removeAttribute('aria-describedby')
      else anchor.setAttribute('aria-describedby', previous)
    }
  }, [tooltip, tooltipId])

  useLayoutEffect(() => {
    if (!tooltip || !tooltipRef.current) return

    const updatePosition = () => {
      if (!tooltipRef.current) return
      const rect = tooltipRef.current.getBoundingClientRect()
      setPosition(calculatePosition(
        tooltip.anchor,
        tooltip.preferredPlacement,
        rect.width,
        rect.height
      ))
    }

    updatePosition()
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(updatePosition)
    resizeObserver?.observe(tooltip.anchor)
    resizeObserver?.observe(tooltipRef.current)

    return () => resizeObserver?.disconnect()
  }, [tooltip])

  if (!tooltip || typeof document === 'undefined') return null

  return createPortal(
    <div
      id={tooltipId}
      ref={tooltipRef}
      role="tooltip"
      className="instant-tooltip"
      data-placement={position?.placement ?? tooltip.preferredPlacement}
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? 'visible' : 'hidden',
      }}
    >
      {tooltip.text}
    </div>,
    document.body
  )
}
