'use client'

import { useEffect, type KeyboardEvent, type RefObject } from 'react'
import { getFocusableElements } from '@/lib/accessibility'

export function keepTaskDialogFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented) return
  const container = event.currentTarget
  const controls = getFocusableElements(container).filter(control => {
    if (control.matches('[tabindex="-1"]')) return false
    if (typeof control.checkVisibility === 'function') return control.checkVisibility({ visibilityProperty: true })
    return !control.closest('[hidden], [inert], .hidden')
  })

  const first = controls[0]
  if (!first) {
    event.preventDefault()
    container.focus()
    return
  }

  const last = controls[controls.length - 1]
  const active = document.activeElement
  if ((event.shiftKey && (active === first || active === container)) || (!event.shiftKey && active === last)) {
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next.focus()
  }
}

export function useTaskDialogFocus(
  dialogRef: RefObject<HTMLElement>,
  initialFocusRef?: RefObject<HTMLElement>
) {
  useEffect(() => {
    const previousFocus = document.activeElement
    const initialFocus = initialFocusRef?.current || dialogRef.current
    initialFocus?.focus({ preventScroll: true })

    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true })
      }
    }
  }, [dialogRef, initialFocusRef])
}
