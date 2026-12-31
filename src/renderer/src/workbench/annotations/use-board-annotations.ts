import { z } from 'zod'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { CycleTaskReference } from '../version-cycle/ports'
import {
  annotationMatches,
  type AnnotationMatch,
  type AnnotationRef,
  type BoardAnnotation
} from './types'

export type AnnotationPopoverTarget = {
  id: string
  ref: AnnotationRef
  rect: { left: number; top: number; bottom: number }
}

type AnnotationSession = {
  annotations: BoardAnnotation[]
  annotating: boolean
  panelOpen: boolean
  popover: AnnotationPopoverTarget | null
}

const EMPTY_SESSION: AnnotationSession = {
  annotations: [],
  annotating: false,
  panelOpen: false,
  popover: null
}
const sessions = new Map<string, AnnotationSession>()
const listeners = new Map<string, Set<() => void>>()

const storedNotes = z.array(
  z.object({
    id: z.string(),
    text: z.string(),
    ref: z.object({
      kind: z.enum(['goal', 'goal-title', 'acceptance', 'metrics', 'issue', 'board']),
      label: z.string(),
      goalId: z.string().optional(),
      repository: z.string().optional(),
      issueNumber: z.number().optional()
    })
  })
)

// Only material boards opt into recovery. Popovers and panel state stay transient.
const getSession = (boardId: string): AnnotationSession => {
  const current = sessions.get(boardId)
  if (current) {
    return current
  }
  let initial = EMPTY_SESSION
  if (boardId.startsWith('material-notes:')) {
    try {
      const annotations = storedNotes.parse(JSON.parse(localStorage.getItem(boardId) ?? '[]'))
      initial = { ...EMPTY_SESSION, annotations }
    } catch {
      /* Storage may be unavailable. Keep editing in memory. */
    }
  }
  sessions.set(boardId, initial)
  return initial
}

const patchSession = (boardId: string, patch: Partial<AnnotationSession>) => {
  sessions.set(boardId, { ...getSession(boardId), ...patch })
  if (patch.annotations && boardId.startsWith('material-notes:')) {
    try {
      if (patch.annotations.length) {
        localStorage.setItem(boardId, JSON.stringify(patch.annotations))
      } else {
        localStorage.removeItem(boardId)
      }
    } catch {
      /* The session is still available in memory. */
    }
  }
  listeners.get(boardId)?.forEach((listener) => listener())
}

const subscribeBoard = (boardId: string, listener: () => void) => {
  let boardListeners = listeners.get(boardId)
  if (!boardListeners) {
    boardListeners = new Set()
    listeners.set(boardId, boardListeners)
  }
  const set = boardListeners
  set.add(listener)
  return () => {
    set.delete(listener)
    if (!set.size) {
      listeners.delete(boardId)
    }
  }
}

/**
 * Annotation state for one board: ordered records,
 * order-based global numbering shared by board markers and panel cards, mode
 * and popover lifecycle. Esc only collapses the popover; exiting the mode is
 * exclusively the toggle shortcut / header button (#444, 2026-10-29).
 * Cascading goal removal filters by structured ref, not label prefixes.
 * `boardId` is the board's identity string (scope + version); sessions persist
 * across unmounts so screen switches keep each board's unsent notes.
 */
export function useBoardAnnotations(boardId: string) {
  const subscribe = useCallback(
    (listener: () => void) => subscribeBoard(boardId, listener),
    [boardId]
  )
  const getSnapshot = useCallback(() => getSession(boardId), [boardId])
  const { annotations, annotating, panelOpen, popover } = useSyncExternalStore(
    subscribe,
    getSnapshot
  )

  const numbered = useMemo(
    () => annotations.map((item, index) => ({ ...item, number: index + 1 })),
    [annotations]
  )

  const add = useCallback(
    (ref: AnnotationRef, text: string) => {
      const trimmed = text.trim()
      if (!trimmed) {
        return
      }
      const current = getSession(boardId)
      patchSession(boardId, {
        annotations: [
          ...current.annotations,
          { id: `${Date.now()}-${current.annotations.length}`, ref, text: trimmed }
        ]
      })
    },
    [boardId]
  )

  const update = useCallback(
    (id: string, text: string) => {
      const current = getSession(boardId)
      patchSession(boardId, {
        annotations: current.annotations.map((item) =>
          item.id === id ? { ...item, text: text.trim() } : item
        )
      })
    },
    [boardId]
  )

  const remove = useCallback(
    (id: string) => {
      const current = getSession(boardId)
      patchSession(boardId, { annotations: current.annotations.filter((item) => item.id !== id) })
    },
    [boardId]
  )

  /** Goal deletion cascade: every annotation referencing the goal (board-level records have no goalId and stay). */
  const removeForGoal = useCallback(
    (goalId: string) => {
      const current = getSession(boardId)
      patchSession(boardId, {
        annotations: current.annotations.filter((item) => item.ref.goalId !== goalId),
        popover: current.popover && current.popover.ref.goalId === goalId ? null : current.popover
      })
    },
    [boardId]
  )

  const numbersFor = useCallback(
    (match: AnnotationMatch): number[] =>
      numbered.filter((item) => annotationMatches(item.ref, match)).map((item) => item.number),
    [numbered]
  )

  const openPopover = useCallback(
    (ref: AnnotationRef, rect: DOMRect) => {
      patchSession(boardId, {
        popover: {
          id: `${ref.kind}-${Date.now()}`,
          ref,
          rect: { left: rect.left, top: rect.top, bottom: rect.bottom }
        },
        panelOpen: true
      })
    },
    [boardId]
  )

  const closePopover = useCallback(() => {
    patchSession(boardId, { popover: null })
  }, [boardId])

  const openPanel = useCallback(() => {
    patchSession(boardId, { panelOpen: true })
  }, [boardId])

  const closePanel = useCallback(() => {
    patchSession(boardId, { panelOpen: false, popover: null })
  }, [boardId])

  /**
   * Sent notes leave the board (send-success receipt). Identity switches need no
   * clearing — they are separate keys — so boards must not wire this to an
   * identity effect; that coupling is what wiped the other screen's notes.
   */
  const clearAll = useCallback(() => {
    patchSession(boardId, { annotations: [], popover: null })
  }, [boardId])

  /** Model-side material edits may remove annotated objects: keep notes when anchors disappear. */
  const pruneMissing = useCallback(
    (hasGoal: (goalId: string) => boolean, references: readonly CycleTaskReference[] | null) => {
      const survives = (ref: AnnotationRef): boolean => {
        if (ref.kind === 'board') {
          return true
        }
        if (!ref.goalId || !hasGoal(ref.goalId)) {
          return false
        }
        return (
          ref.kind !== 'issue' ||
          ref.issueNumber === undefined ||
          !references ||
          references.some(
            (task) =>
              task.goalId === ref.goalId &&
              task.number === ref.issueNumber &&
              (!ref.repository || task.repository === ref.repository)
          )
        )
      }
      const current = getSession(boardId)
      patchSession(boardId, {
        popover: current.popover && !survives(current.popover.ref) ? null : current.popover
      })
    },
    [boardId]
  )

  const toggleMode = useCallback(() => {
    const current = getSession(boardId)
    const next = !current.annotating
    patchSession(boardId, { annotating: next, popover: null, panelOpen: next })
  }, [boardId])

  // The popover anchors to a board element rect: after a screen switch the rect is
  // stale, so drop only the popover on unmount while notes/mode/panel survive.
  useEffect(
    () => () => {
      if (sessions.has(boardId)) {
        patchSession(boardId, { popover: null })
      }
    },
    [boardId]
  )

  useEffect(() => {
    if (!annotating) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      // Why: Radix dismissable layers close their popover on Esc with
      // preventDefault but no stopPropagation; without this guard one Esc
      // would both close the send menu and tear down the annotation session.
      if (event.defaultPrevented) {
        return
      }
      // Esc only collapses the popover (layer convention). It never exits the
      // mode — exit is exclusively the toggle shortcut / header button (#444).
      if (getSession(boardId).popover) {
        patchSession(boardId, { popover: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [annotating, boardId])

  return {
    boardId,
    annotations,
    numbered,
    annotating,
    panelOpen,
    popover,
    add,
    update,
    remove,
    removeForGoal,
    numbersFor,
    openPopover,
    closePopover,
    openPanel,
    closePanel,
    clearAll,
    pruneMissing,
    toggleMode
  }
}
