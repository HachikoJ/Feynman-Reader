/**
 * Focus management helpers shared by modals, drawers, and reader panels.
 */

const FOCUSABLE_SELECTORS = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(', ')

function isVisibleControl(element: HTMLElement): boolean {
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({ visibilityProperty: true })
  }
  return !element.closest('[hidden], [inert], .hidden')
}

export function getFocusableElements(container: HTMLElement = document.body): HTMLElement[] {
  return (Array.from(container.querySelectorAll(FOCUSABLE_SELECTORS)) as HTMLElement[]).filter(isVisibleControl)
}

export function trapFocus(container: HTMLElement): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Tab') return
    const focusableElements = getFocusableElements(container)
    const firstElement = focusableElements[0]
    const lastElement = focusableElements[focusableElements.length - 1]
    if (!firstElement || !lastElement) {
      event.preventDefault()
      container.focus()
      return
    }

    if (event.shiftKey) {
      if (document.activeElement === firstElement || !container.contains(document.activeElement)) {
        event.preventDefault()
        lastElement.focus()
      }
    } else if (document.activeElement === lastElement || !container.contains(document.activeElement)) {
      event.preventDefault()
      firstElement.focus()
    }
  }

  container.addEventListener('keydown', handleKeyDown)
  const initialElements = getFocusableElements(container)
  initialElements[0]?.focus()

  return () => {
    container.removeEventListener('keydown', handleKeyDown)
  }
}
