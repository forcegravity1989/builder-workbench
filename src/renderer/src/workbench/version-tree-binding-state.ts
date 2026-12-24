import { useSyncExternalStore } from 'react'
import type { Worktree } from '../../../shared/worktree/types'

export type SuggestedProjectBinding = {
  projectId: string
  cycleId: string
  version: string
  goalId: string
}
let suggestion: SuggestedProjectBinding | undefined
export function suggestedProjectBinding(tree: Worktree) {
  return selectedTree === tree ? suggestion : undefined
}

let selectedTree: Worktree | null = null
const listeners = new Set<() => void>()

export function selectVersionBindingTree(
  tree: Worktree | null,
  target?: SuggestedProjectBinding
): void {
  suggestion = target
  selectedTree = tree
  for (const listener of listeners) {
    listener()
  }
}

export function useVersionBindingTree(): Worktree | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => selectedTree,
    () => null
  )
}
