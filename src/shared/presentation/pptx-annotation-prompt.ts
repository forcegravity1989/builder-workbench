import type { PresentationAnnotation, SlideRectPt } from './presentation-types'

function formatRectPt(rect: SlideRectPt): string {
  return `x=${Math.round(rect.x)}pt, y=${Math.round(rect.y)}pt, w=${Math.round(rect.w)}pt, h=${Math.round(rect.h)}pt`
}

function truncateExcerpt(text: string, maxLen = 80): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact.length <= maxLen) {
    return compact
  }
  return `${compact.slice(0, maxLen - 1)}…`
}

export function formatAnnotationTargetSummary(annotation: PresentationAnnotation): string {
  if (annotation.target.kind === 'shape') {
    const label = annotation.target.shapeName || `Shape #${annotation.target.shapeId}`
    return `第 ${annotation.slideNumber} 页 · ${label} (#${annotation.target.shapeId})`
  }
  const topCandidate = annotation.target.candidates[0]
  if (topCandidate) {
    return `第 ${annotation.slideNumber} 页 · 框选区域（主候选：${topCandidate.shapeName} #${topCandidate.shapeId}）`
  }
  return `第 ${annotation.slideNumber} 页 · 框选区域`
}

/**
 * Formats one or more PPTX slide annotations into a structured prompt ready to
 * send through Monica's existing Agent note-delivery channel.
 */
export function buildPresentationAnnotationPrompt({
  filePath,
  fileHash,
  annotations
}: {
  filePath: string
  fileHash?: string
  annotations: readonly PresentationAnnotation[]
}): string {
  if (annotations.length === 0) {
    return ''
  }

  const lines: string[] = [
    `请根据以下针对演示文稿的批注修改文件：\`${filePath}\``,
    ...(fileHash ? [`文件指纹：\`${fileHash}\``] : []),
    ''
  ]

  annotations.forEach((item, idx) => {
    lines.push(`${idx + 1}. **${formatAnnotationTargetSummary(item)}**`)
    if (item.target.kind === 'shape') {
      lines.push(
        `   - 定位：Slide ${item.slideNumber} · shapeId=\`${item.target.shapeId}\` · 类型=\`${item.target.shapeKind}\` · 区域(${formatRectPt(item.target.rect)})`
      )
      if (item.target.textSummary.trim()) {
        lines.push(`   - 当前文案：「${truncateExcerpt(item.target.textSummary)}」`)
      }
    } else {
      lines.push(
        `   - 框选区域：Slide ${item.slideNumber} · 区域(${formatRectPt(item.target.rect)})`
      )
      if (item.target.candidates.length > 0) {
        const candidateText = item.target.candidates
          .slice(0, 3)
          .map((c) => `${c.shapeName} (#${c.shapeId})`)
          .join('、')
        lines.push(`   - 命中候选形状：${candidateText}`)
      }
    }
    lines.push(`   - 修改意见：${item.comment.trim()}`)
    lines.push('')
  })

  lines.push('请在修改时尽量保留原有版式、字号与主题配色，只改动上述指定幻灯片与形状内容。')
  return lines.join('\n').trim()
}
