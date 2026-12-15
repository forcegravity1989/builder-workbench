export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  if (bytes < 1024) {
    return `${Math.trunc(bytes)} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(bytes >= 100 * 1024 ? 0 : 1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return '0'
  }
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`
  }
  if (tokens >= 1000) {
    const thousands = tokens / 1000
    return Number.isInteger(thousands) ? `${thousands}K` : `${thousands.toFixed(1)}K`
  }
  return String(Math.trunc(tokens))
}

export function formatCompressionSavings(rawBytes: number, wireBytes: number): string {
  if (!Number.isFinite(rawBytes) || rawBytes <= 0) {
    return '—'
  }
  const savedRatio = Math.max(0, 1 - wireBytes / rawBytes)
  return `-${(savedRatio * 100).toFixed(1)}%`
}

export function formatCompressionRatioPercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) {
    return '—'
  }
  return `${(ratio * 100).toFixed(1)}%`
}

export function formatDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return '—'
  }
  if (durationMs < 10) {
    return `${durationMs.toFixed(1)} ms`
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`
  }
  return `${(durationMs / 1000).toFixed(2)} s`
}
