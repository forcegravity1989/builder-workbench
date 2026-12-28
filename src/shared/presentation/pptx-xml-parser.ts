export type XmlNode = {
  tag: string
  localName: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
}

export function decodeXmlEntities(input: string): string {
  if (!input.includes('&')) {
    return input
  }
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full
    }
    return NAMED_ENTITIES[entity] ?? full
  })
}

function localNameOf(tag: string): string {
  const idx = tag.indexOf(':')
  return idx !== -1 ? tag.slice(idx + 1) : tag
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(raw)) !== null) {
    const name = match[1]
    const value = decodeXmlEntities(match[2] ?? match[3] ?? '')
    attrs[name] = value
    const local = localNameOf(name)
    if (local !== name && !(local in attrs)) {
      attrs[local] = value
    }
  }
  return attrs
}

/**
 * Lightweight, zero-dependency XML parser tailored for OOXML documents.
 * Preserves element order, attributes (both prefixed and local names), and text nodes.
 */
export function parseXml(xml: string): XmlNode | null {
  const root: XmlNode = { tag: '#root', localName: '#root', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  let pos = 0
  const len = xml.length

  while (pos < len) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1) {
      const tail = xml.slice(pos)
      const top = stack.at(-1)
      if (tail && top) {
        top.text += decodeXmlEntities(tail)
      }
      break
    }

    if (lt > pos) {
      const textChunk = xml.slice(pos, lt)
      const top = stack.at(-1)
      if (textChunk && top) {
        top.text += decodeXmlEntities(textChunk)
      }
    }

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      if (end === -1) {
        return null
      }
      pos = end + 3
      continue
    }

    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      if (end === -1) {
        return null
      }
      const top = stack.at(-1)
      if (top) {
        top.text += xml.slice(lt + 9, end)
      }
      pos = end + 3
      continue
    }

    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      if (end === -1) {
        return null
      }
      pos = end + 2
      continue
    }

    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) {
        return null
      }
      pos = end + 1
      continue
    }

    const gt = findTagEnd(xml, lt + 1)
    if (gt === -1) {
      return null
    }

    const inside = xml.slice(lt + 1, gt).trim()
    pos = gt + 1

    if (!inside) {
      continue
    }

    if (inside.startsWith('/')) {
      const closeTag = inside.slice(1).trim()
      if (stack.length > 1 && stack.at(-1)?.tag === closeTag) {
        stack.pop()
      } else {
        // Recover from minor mismatch by popping back to the matching tag if present.
        let found = -1
        for (let i = stack.length - 1; i >= 1; i -= 1) {
          if (stack[i].tag === closeTag) {
            found = i
            break
          }
        }
        if (found !== -1) {
          stack.length = found
        }
      }
      continue
    }

    const selfClosing = inside.endsWith('/')
    const body = selfClosing ? inside.slice(0, -1).trim() : inside
    const spaceIdx = body.search(/\s/)
    const tag = spaceIdx === -1 ? body : body.slice(0, spaceIdx)
    const rawAttrs = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1)
    const node: XmlNode = {
      tag,
      localName: localNameOf(tag),
      attrs: rawAttrs ? parseAttributes(rawAttrs) : {},
      children: [],
      text: ''
    }
    const top = stack.at(-1)
    if (top) {
      top.children.push(node)
    }
    if (!selfClosing) {
      stack.push(node)
    }
  }

  return root.children[0] ?? null
}

function findTagEnd(xml: string, start: number): number {
  let quote: '"' | "'" | null = null
  for (let i = start; i < xml.length; i += 1) {
    const ch = xml[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

export function findChild(
  node: XmlNode | null | undefined,
  localName: string
): XmlNode | undefined {
  return node?.children.find((child) => child.localName === localName)
}

export function findChildren(node: XmlNode | null | undefined, localName: string): XmlNode[] {
  if (!node) {
    return []
  }
  return node.children.filter((child) => child.localName === localName)
}

export function findDescendant(
  node: XmlNode | null | undefined,
  localName: string
): XmlNode | undefined {
  if (!node) {
    return undefined
  }
  for (const child of node.children) {
    if (child.localName === localName) {
      return child
    }
    const nested = findDescendant(child, localName)
    if (nested) {
      return nested
    }
  }
  return undefined
}

export function collectText(node: XmlNode | null | undefined): string {
  if (!node) {
    return ''
  }
  let result = node.text
  for (const child of node.children) {
    result += collectText(child)
  }
  return result
}
