import { useLayoutEffect, useRef, type ReactNode } from 'react'

const FADE_WIDTH = 16
const SCROLL_PX_PER_MS = 0.14
const fadeStyle: React.CSSProperties & { '--footer-fade-width': string } = {
  '--footer-fade-width': `${FADE_WIDTH}px`
}

export function WorkbenchFooterNavigation({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null)
  const pointerX = useRef<number | null>(null)
  const frame = useRef<number | null>(null)

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const strip = viewport?.firstElementChild
    if (!viewport || !strip) {
      return
    }
    const updateEdges = (): void => {
      viewport.toggleAttribute('data-fade-left', viewport.scrollLeft > 0)
      viewport.toggleAttribute(
        'data-fade-right',
        viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1
      )
    }
    const observer = new ResizeObserver(updateEdges)
    observer.observe(viewport)
    observer.observe(strip)
    viewport.addEventListener('scroll', updateEdges, { passive: true })
    updateEdges()
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', updateEdges)
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current)
      }
      frame.current = null
    }
  }, [])

  return (
    <div
      ref={viewportRef}
      className="workbench-footer-viewport"
      style={fadeStyle}
      onPointerMove={(event) => {
        if (
          event.pointerType !== 'mouse' ||
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        ) {
          return
        }
        pointerX.current = event.clientX
        if (frame.current !== null) {
          return
        }
        const viewport = event.currentTarget
        let lastTime = performance.now()
        let remainder = 0
        const step = (now: number): void => {
          frame.current = null
          const point = pointerX.current
          if (point === null) {
            return
          }
          const { left, right } = viewport.getBoundingClientRect()
          const canGoLeft = viewport.scrollLeft > 0
          const canGoRight = viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1
          const direction =
            canGoLeft && point >= left && point < left + FADE_WIDTH
              ? -1
              : canGoRight && point <= right && point > right - FADE_WIDTH
                ? 1
                : 0
          if (!direction) {
            return
          }
          const distance = remainder + direction * Math.min(now - lastTime, 32) * SCROLL_PX_PER_MS
          const pixels = Math.trunc(distance)
          viewport.scrollLeft += pixels
          remainder = distance - pixels
          lastTime = now
          frame.current = requestAnimationFrame(step)
        }
        frame.current = requestAnimationFrame(step)
      }}
      onPointerLeave={() => {
        pointerX.current = null
      }}
      onFocus={(event) => {
        const viewport = event.currentTarget
        const target = event.target
        if (!viewport.contains(target) || !target.matches(':focus-visible')) {
          return
        }
        const bounds = viewport.getBoundingClientRect()
        const button = target.getBoundingClientRect()
        const left = bounds.left + FADE_WIDTH
        const right = bounds.right - FADE_WIDTH
        if (button.left < left) {
          viewport.scrollLeft += Math.floor(button.left - left)
        } else if (button.right > right) {
          viewport.scrollLeft += Math.ceil(button.right - right)
        }
      }}
    >
      {children}
    </div>
  )
}
