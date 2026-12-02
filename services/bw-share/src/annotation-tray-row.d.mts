export function annotationTrayRow<Node, Element>(
  createElement: (
    tag: 'div',
    props: { className: string; key?: string },
    ...children: (Node | Element | string | null | undefined)[]
  ) => Element,
  options: {
    rowProps?: { key: string }
    index: number
    title?: Node
    comment?: Node
    meta?: Node
    actions?: Node
    editor?: Element
  }
): Element
