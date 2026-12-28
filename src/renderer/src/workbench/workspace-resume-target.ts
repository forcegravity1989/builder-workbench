// Virtual rows outside the scroll viewport still have a measurable rectangle.
export function visibleResumeTarget(anchor: Element) {
  const panel = anchor.closest('[data-tour-right-panel]')
  if (!panel) {
    return null
  }
  for (const selector of [
    '[data-tour-resume-action]',
    '[data-tour-resume-expand][aria-expanded="false"]'
  ]) {
    for (const element of panel.querySelectorAll(selector)) {
      const rect = element.getBoundingClientRect()
      const hit = element.ownerDocument.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2
      )
      if (rect.width && rect.height && element.contains(hit)) {
        return { element, rect }
      }
    }
  }
  return null
}
