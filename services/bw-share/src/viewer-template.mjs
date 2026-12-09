import { readFileSync } from 'node:fs'

export function loadViewerHtml() {
  const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
  return read('./viewer.html')
    .replace('/*__ANNOTATION_TRAY_CSS__*/', () => read('./annotation-tray-row.css'))
    .replace('/*__ANNOTATION_TRAY_JS__*/', () => read('./annotation-tray-row.mjs'))
}

/**
 * @param {string} template
 * @param {{fileName: string, createdAt: string}} meta
 * @param {import('./payload.mjs').ShareWorkspaceLink | null | undefined} workspace
 */
export function renderViewerHtml(template, meta, workspace) {
  return Buffer.from(
    template
      .replaceAll('__BW_FILE_NAME__', () => escapeHtml(meta.fileName))
      .replaceAll('__BW_CREATED_AT__', () => escapeHtml(meta.createdAt))
      .replaceAll('__BW_WORKSPACE__', () => escapeHtml(JSON.stringify(workspace ?? null))),
    'utf8'
  )
}
/**
 * The viewer template interpolates share metadata (user-chosen file names) into a trusted
 * same-origin page, so it must never carry markup through.
 *
 * @param {string} value
 */
function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
