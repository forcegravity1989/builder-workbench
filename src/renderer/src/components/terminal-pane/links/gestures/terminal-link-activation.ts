import { isMacPlatform } from '../terminal-link-open-hints'

export function isTerminalLinkActivation(
  event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'> | undefined
): boolean {
  return isMacPlatform() ? Boolean(event?.metaKey) : Boolean(event?.ctrlKey)
}

type TerminalLinkMouseEvent = Pick<MouseEvent, 'ctrlKey' | 'metaKey'> &
  Partial<Pick<MouseEvent, 'altKey' | 'button' | 'shiftKey'>>

export function isTerminalLinkDirectActivation(event: TerminalLinkMouseEvent | undefined): boolean {
  return Boolean(
    event &&
    (event.button === undefined || event.button === 0) &&
    !event.altKey &&
    isTerminalLinkActivation(event)
  )
}

export function isTerminalLinkActionActivation(event: TerminalLinkMouseEvent | undefined): boolean {
  return Boolean(
    event &&
    (event.button === undefined || event.button === 0) &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey
  )
}

export function isTerminalMiddleClickActivation(
  event: TerminalLinkMouseEvent | undefined
): boolean {
  return Boolean(
    event &&
    event.button === 1 &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey
  )
}

/**
 * Option/Alt + left click with no other modifiers. Unlike the ctrl/cmd gestures this is not
 * a general link gesture: only workbench task links claim it, so ordinary Alt+click keeps
 * reaching the terminal/TUI.
 */
export function isTerminalLinkAltClickActivation(
  event: TerminalLinkMouseEvent | undefined
): boolean {
  return Boolean(
    event &&
    (event.button === undefined || event.button === 0) &&
    event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey
  )
}

export function isTerminalOwnedLinkGesture(event: TerminalLinkMouseEvent | undefined): boolean {
  return (
    isTerminalLinkDirectActivation(event) ||
    isTerminalLinkActionActivation(event) ||
    isTerminalMiddleClickActivation(event)
  )
}
