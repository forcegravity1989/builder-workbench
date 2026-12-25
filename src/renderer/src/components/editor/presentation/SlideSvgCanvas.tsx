import React from 'react'
import type { ParsedSlide, SlideShape } from '../../../../../shared/presentation/presentation-types'

type SlideSvgCanvasProps = {
  slide: ParsedSlide
  slideWidthPt: number
  slideHeightPt: number
  scale: number
}

function borderRadiusForGeometry(geometry: string | undefined, scale: number): string | undefined {
  if (!geometry) {
    return undefined
  }
  if (geometry === 'ellipse' || geometry === 'oval') {
    return '9999px'
  }
  if (geometry.includes('roundRect') || geometry.includes('RoundRect')) {
    return `${Math.max(4, 10 * scale)}px`
  }
  return undefined
}

function renderShapeBody(shape: SlideShape, scale: number): React.ReactNode {
  if (shape.kind === 'image') {
    if (shape.imageDataUrl) {
      return (
        <img
          src={shape.imageDataUrl}
          alt={shape.name}
          className="h-full w-full object-contain select-none pointer-events-none"
          draggable={false}
        />
      )
    }
    return (
      <div className="flex h-full w-full items-center justify-center border border-dashed border-border bg-muted text-muted-foreground text-xs">
        {shape.name}
      </div>
    )
  }

  if (shape.kind === 'table' && shape.table) {
    const totalColW = shape.table.colWidthsPt.reduce((sum, w) => sum + w, 0) || shape.rect.w || 1
    return (
      <div className="h-full w-full overflow-hidden">
        <table className="h-full w-full border-collapse table-fixed">
          {shape.table.colWidthsPt.length > 0 ? (
            <colgroup>
              {shape.table.colWidthsPt.map((w, i) => (
                <col key={i} style={{ width: `${(w / totalColW) * 100}%` }} />
              ))}
            </colgroup>
          ) : null}
          <tbody>
            {shape.table.rows.map((row, rowIdx) => (
              <tr key={rowIdx}>
                {row.cells.map((cell, cellIdx) => {
                  if (cell.merged) {
                    return null
                  }
                  return (
                    <td
                      key={cellIdx}
                      colSpan={cell.colSpan}
                      rowSpan={cell.rowSpan}
                      style={{
                        backgroundColor: cell.fill ?? (rowIdx === 0 ? '#E2E8F0' : '#FFFFFF'),
                        border: `${Math.max(0.5, scale)}px solid #CBD5E1`,
                        padding: `${Math.max(2, 4 * scale)}px ${Math.max(3, 6 * scale)}px`,
                        fontSize: `${Math.max(7, 11 * scale)}px`,
                        fontWeight: cell.bold || rowIdx === 0 ? 600 : 400,
                        textAlign: cell.align ?? 'left',
                        color: '#1E293B',
                        lineHeight: 1.35,
                        verticalAlign: 'middle',
                        overflow: 'hidden',
                        wordBreak: 'break-word'
                      }}
                    >
                      {cell.text}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  if (shape.kind === 'chart') {
    return (
      <div
        className="flex h-full w-full flex-col items-center justify-center rounded border border-dashed border-primary/50 bg-primary/10 text-primary"
        style={{ fontSize: `${Math.max(8, 12 * scale)}px` }}
      >
        <span className="font-medium">{shape.name}</span>
      </div>
    )
  }

  const paragraphs = shape.paragraphs ?? []
  if (paragraphs.length === 0) {
    return null
  }

  return (
    <div
      className="h-full w-full overflow-hidden flex flex-col justify-start"
      style={{
        padding: `${Math.max(1, 4 * scale)}px ${Math.max(2, 6 * scale)}px`
      }}
    >
      {paragraphs.map((p, pIdx) => {
        const hasContent = p.runs.some((r) => r.text.length > 0)
        if (!hasContent) {
          return <div key={pIdx} style={{ height: `${Math.max(3, 8 * scale)}px` }} />
        }
        return (
          <p
            key={pIdx}
            style={{
              margin: 0,
              marginBottom: `${Math.max(1, 3 * scale)}px`,
              paddingLeft: p.level ? `${p.level * 14 * scale}px` : undefined,
              textAlign: p.align ?? 'left',
              lineHeight: 1.35,
              wordBreak: 'break-word'
            }}
          >
            {p.bullet ? (
              <span
                style={{
                  marginRight: `${Math.max(2, 5 * scale)}px`,
                  fontSize: `${Math.max(6, (p.runs[0]?.fontSizePt ?? 16) * scale)}px`,
                  color: p.runs[0]?.color ?? '#1E293B'
                }}
              >
                {p.bullet}
              </span>
            ) : null}
            {p.runs.map((run, rIdx) => {
              if (run.text === '\n') {
                return <br key={rIdx} />
              }
              const fontSizePx = Math.max(6, (run.fontSizePt ?? 16) * scale)
              return (
                <span
                  key={rIdx}
                  style={{
                    fontSize: `${fontSizePx}px`,
                    fontWeight: run.bold ? 700 : 400,
                    fontStyle: run.italic ? 'italic' : 'normal',
                    textDecoration: run.underline ? 'underline' : 'none',
                    color: run.color ?? '#1E293B',
                    fontFamily: run.fontFamily
                      ? `"${run.fontFamily}", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`
                      : '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
                  }}
                >
                  {run.text}
                </span>
              )
            })}
          </p>
        )
      })}
    </div>
  )
}

export function SlideSvgCanvas({
  slide,
  slideWidthPt,
  slideHeightPt,
  scale
}: SlideSvgCanvasProps): React.JSX.Element {
  const widthPx = slideWidthPt * scale
  const heightPx = slideHeightPt * scale

  return (
    <div
      className="relative overflow-hidden select-none"
      style={{
        width: `${widthPx}px`,
        height: `${heightPx}px`,
        backgroundColor: slide.backgroundColor ?? '#FFFFFF',
        backgroundImage: slide.backgroundImageDataUrl
          ? `url(${slide.backgroundImageDataUrl})`
          : undefined,
        backgroundSize: 'cover',
        backgroundPosition: 'center'
      }}
    >
      {slide.shapes.map((shape) => {
        const leftPct = (shape.rect.x / slideWidthPt) * 100
        const topPct = (shape.rect.y / slideHeightPt) * 100
        const widthPct = (shape.rect.w / slideWidthPt) * 100
        const heightPct = (shape.rect.h / slideHeightPt) * 100

        return (
          <div
            key={`${shape.id}-${shape.zOrder}`}
            data-slide-shape-id={shape.id}
            style={{
              position: 'absolute',
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
              zIndex: shape.zOrder,
              transform: shape.rotationDeg ? `rotate(${shape.rotationDeg}deg)` : undefined,
              backgroundColor:
                shape.kind === 'shape' || shape.kind === 'text' ? shape.fill : undefined,
              border:
                shape.stroke && (shape.kind === 'shape' || shape.kind === 'text')
                  ? `${Math.max(0.75, (shape.strokeWidthPt ?? 1) * scale)}px solid ${shape.stroke}`
                  : undefined,
              borderRadius: borderRadiusForGeometry(shape.geometry, scale),
              boxSizing: 'border-box'
            }}
          >
            {renderShapeBody(shape, scale)}
          </div>
        )
      })}
    </div>
  )
}
