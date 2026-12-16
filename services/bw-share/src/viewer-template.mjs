import { readFileSync } from 'node:fs'

export function loadViewerHtml() {
  const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
  return read('./viewer.html')
    .replace('/*__ANNOTATION_TRAY_CSS__*/', () => read('./annotation-tray-row.css'))
    .replace('/*__ANNOTATION_CONTROLS__*/', () => read('./annotation-controls.mjs'))
    .replace('/*__REVIEW_CONTEXT__*/', () => read('./annotation-context.mjs'))
    .replace('/*__ANNOTATION_TRAY_JS__*/', () => read('./annotation-tray-row.mjs'))
}
