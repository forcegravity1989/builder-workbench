export function annotationTrayRow(
  createElement,
  { rowProps, index, title, comment, meta, actions, editor }
) {
  const number = createElement('div', { className: 'annotation-tray-number' }, String(index + 1))
  const body =
    editor ??
    createElement(
      'div',
      { className: 'annotation-tray-main' },
      createElement('div', { className: 'annotation-tray-title' }, title),
      createElement('div', { className: 'annotation-tray-comment' }, comment),
      createElement('div', { className: 'annotation-tray-meta' }, meta)
    )
  return createElement(
    'div',
    { ...rowProps, className: 'annotation-tray-row' },
    number,
    body,
    actions == null ? null : createElement('div', { className: 'annotation-tray-actions' }, actions)
  )
}
