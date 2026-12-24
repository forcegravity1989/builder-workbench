import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import './board-ui.css'

/**
 * G3 board icon button: icon-only control with an accurate accessible name and
 * a short hover/focus tooltip on the Orca Radix primitive (Esc closes it
 * natively). The hand-rolled prototype tooltip is not carried over.
 */
export function BoardIconButton({
  label,
  className = '',
  children,
  ...props
}: {
  label: string
  children: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        className={`g3-icon-button ${className}`.trim()}
        aria-label={label}
        {...props}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom" showArrow={false}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * G3 board action button: icon + short verb text (2026-10-22 真机反馈轮).
 * 对象级动作点不再用纯小图标——真机验证隐蔽;动词 + 宾语的通行写法,
 * AI 角色由图标与发送弹窗标题承载。
 */
export function BoardActionButton({
  children,
  className = '',
  ...props
}: {
  children: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`g3-action-button ${className}`.trim()} {...props}>
      {children}
    </button>
  )
}

const BULLET_LINE_RE = /^[-*•]\s+(.+)$/
const ORDERED_LINE_RE = /^\d+[.)、]\s+(.+)$/

type LineItem = { id: string; text: string }

type LineBlock =
  | { id: string; kind: 'p'; text: string }
  | { id: string; kind: 'ul'; items: LineItem[] }
  | { id: string; kind: 'ol'; items: LineItem[] }

function parseBoardLines(lines: string[]): LineBlock[] {
  const blocks: LineBlock[] = []
  let lineNo = 0
  for (const raw of lines) {
    lineNo += 1
    const line = raw.trim()
    if (!line) {
      continue
    }
    const itemId = `l${lineNo}:${line.slice(0, 24)}`
    const bullet = BULLET_LINE_RE.exec(line)
    if (bullet) {
      const prev = blocks.at(-1)
      if (prev?.kind === 'ul') {
        prev.items.push({ id: itemId, text: bullet[1] })
      } else {
        blocks.push({ id: `ul-${itemId}`, kind: 'ul', items: [{ id: itemId, text: bullet[1] }] })
      }
      continue
    }
    const ordered = ORDERED_LINE_RE.exec(line)
    if (ordered) {
      const prev = blocks.at(-1)
      if (prev?.kind === 'ol') {
        prev.items.push({ id: itemId, text: ordered[1] })
      } else {
        blocks.push({ id: `ol-${itemId}`, kind: 'ol', items: [{ id: itemId, text: ordered[1] }] })
      }
      continue
    }
    blocks.push({ id: `p-${itemId}`, kind: 'p', text: line })
  }
  return blocks
}

/** Renders stored multi-line text with structured paragraphs and lists; empty shows a placeholder. */
export function BoardLines({ text, empty = '待明确' }: { text?: string; empty?: string }) {
  const blocks = parseBoardLines((text || empty).split('\n'))
  return (
    <div className="g3-lines">
      {blocks.map((block) =>
        block.kind === 'ul' ? (
          <ul key={block.id} className="g3-lines-list">
            {block.items.map((item) => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ul>
        ) : block.kind === 'ol' ? (
          <ol key={block.id} className="g3-lines-ol">
            {block.items.map((item) => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ol>
        ) : (
          <p key={block.id}>{block.text}</p>
        )
      )}
    </div>
  )
}
