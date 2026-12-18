import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

export function useProviderListToasts(phase: 'loading' | 'ready' | 'unknown'): void {
  useEffect(() => {
    if (phase === 'unknown') {
      const id = toast.error('无法读取本机模型提供商', { description: '请在列表中重新读取。' })
      return () => toast.dismiss(id)
    }
    if (phase !== 'loading') {
      return
    }
    let id: ReturnType<typeof toast> | undefined
    const timer = window.setTimeout(() => {
      id = toast.loading('正在读取本机模型提供商…')
    }, 300)
    return () => {
      window.clearTimeout(timer)
      if (id !== undefined) {
        toast.dismiss(id)
      }
    }
  }, [phase])
}

export function useAddProviderToast(): {
  showProgress(): void
  stopProgress(): void
} {
  const id = useRef<ReturnType<typeof toast> | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)
  const stopProgress = (): void => {
    window.clearTimeout(timer.current)
    if (id.current !== undefined) {
      toast.dismiss(id.current)
      id.current = undefined
    }
  }
  useEffect(() => stopProgress, [])
  return {
    showProgress: () => {
      timer.current = window.setTimeout(() => {
        id.current = toast.loading('正在添加内置提供商并获取模型…')
      }, 300)
    },
    stopProgress
  }
}
