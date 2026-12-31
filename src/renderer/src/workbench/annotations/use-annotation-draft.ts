import { useState } from 'react'

export function useAnnotationDraft(board: string | undefined, target: string, initial = '') {
  const key = board && `${board}:input:${target}`
  const [draft, set] = useState(() => {
    try {
      return (key && localStorage.getItem(key)) ?? initial
    } catch {
      return initial
    }
  })
  function update(value: string, clear = false) {
    set(value)
    if (!key) {
      return
    }
    try {
      if (clear) {
        localStorage.removeItem(key)
      } else {
        localStorage.setItem(key, value)
      }
    } catch {
      /* Input remains editable even if the disk is full. */
    }
  }
  return {
    draft,
    setDraft: (value: string) => update(value),
    reset: (value = initial) => update(value, true)
  }
}
