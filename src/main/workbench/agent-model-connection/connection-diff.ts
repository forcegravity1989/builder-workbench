import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { createTwoFilesPatch } from 'diff'
import { applyEdits, type Node } from 'jsonc-parser'
import { parse as parseToml } from 'smol-toml'
import type { ModelConnectionDiff } from '../../../shared/workbench/agent-model-connection'
import type { AppliedConnection } from './connection-journal'
import { parseNativeConfig } from './native-config'

const secretField = /(?:key|token|secret|password|authorization|credential|cookie|^headers$)/iu
const secretLiteral = /(?:sk-[A-Za-z0-9_-]+|Bearer\s+[A-Za-z0-9._~+/-]+)/giu
const reference = /^\{(?:file|env):[^{}]+\}$/u
const marker = /\uE000\d+\uE001/gu

type Mask = (value: string) => string

function redact(text: string | null, mask: Mask, retainReferences: boolean): string {
  if (text === null) {
    return ''
  }
  const edits: { offset: number; length: number; content: string }[] = []
  try {
    const root = parseNativeConfig(text).root
    const visit = (node: Node, sensitive = false): void => {
      if (node.type === 'property') {
        const [key, value] = node.children ?? []
        if (value) {
          visit(value, sensitive || secretField.test(String(key?.value)))
        }
      } else if (
        sensitive &&
        node.type === 'string' &&
        (!retainReferences || !reference.test(String(node.value)))
      ) {
        edits.push({
          offset: node.offset,
          length: node.length,
          content: JSON.stringify(mask(String(node.value)))
        })
      } else {
        node.children?.forEach((child) => visit(child, sensitive))
      }
    }
    visit(root)
  } catch {
    const document = parseDocument(text, { prettyErrors: false, logLevel: 'silent' })
    if (document.errors.length || document.warnings.length) {
      return '无法安全生成脱敏差异'
    }
    const visit = (node: unknown, sensitive = false): void => {
      if (isMap(node)) {
        for (const pair of node.items) {
          visit(
            pair.value,
            sensitive || secretField.test(String(isScalar(pair.key) ? pair.key.value : pair.key))
          )
        }
      } else if (isSeq(node)) {
        node.items.forEach((item) => visit(item, sensitive))
      } else if (sensitive && isScalar(node) && node.range) {
        edits.push({
          offset: node.range[0],
          length: node.range[1] - node.range[0],
          content: JSON.stringify(mask(String(node.value)))
        })
      }
    }
    visit(document.contents)
  }
  return applyEdits(text, edits).replace(secretLiteral, mask)
}

function redactToml(text: string | null, mask: Mask): string {
  if (text === null) {
    return ''
  }
  const secrets = new Set<string>()
  const collect = (value: unknown, sensitive = false): void => {
    if (sensitive && typeof value === 'string') {
      secrets.add(value)
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        collect(child, sensitive || secretField.test(key))
      }
    }
  }
  try {
    collect(parseToml(text.replace(/^\uFEFF/u, '')))
    if (!secrets.size) {
      return text.replace(secretLiteral, mask)
    }
    const remaining = new Set(secrets)
    const redacted = text.replace(
      /#[^\r\n]*|"""(?:\\[\s\S]|"{1,2}(?!")|[^"\\])*"""|'[']{2}[\s\S]*?'[']{2}|"(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*'/gu,
      (literal) => {
        if (literal.startsWith('#')) {
          return literal
        }
        const value = parseToml(`value = ${literal}`).value
        if (typeof value !== 'string' || !secrets.has(value)) {
          return literal
        }
        remaining.delete(value)
        return JSON.stringify(mask(value))
      }
    )
    return remaining.size ? '无法安全生成脱敏差异' : redacted.replace(secretLiteral, mask)
  } catch {
    return '无法安全生成脱敏差异'
  }
}

export function nativeConnectionDiffs(
  path: string,
  before: string | null,
  after: string | null,
  previous: AppliedConnection | undefined,
  next: AppliedConnection | null
): ModelConnectionDiff[] {
  const secrets = new Map<string, string>()
  const mask: Mask = (value) => {
    const existing = secrets.get(value)
    if (existing) {
      return existing
    }
    const token = `\uE000${secrets.size}\uE001`
    secrets.set(value, token)
    return token
  }
  const agent = (next ?? previous)?.summary.agent
  const redactConfig = (text: string | null) =>
    agent === 'grok' ? redactToml(text, mask) : redact(text, mask, agent !== 'copilot')
  let left = redactConfig(before)
  let right = redactConfig(after)
  for (const [value, token] of [...secrets].sort(([a], [b]) => b.length - a.length)) {
    if (value) {
      left = left.replaceAll(value, token)
      right = right.replaceAll(value, token)
    }
  }
  // Distinct, private markers preserve add/remove lines when both display values are identical.
  const text = createTwoFilesPatch(
    path,
    path,
    left,
    right,
    '当前配置',
    next ? '应用后配置' : '解除后配置',
    { context: 3 }
  ).replace(marker, '••••')
  const diffs: ModelConnectionDiff[] = [{ path, text }]
  const credential =
    next?.credential.kind === 'unmanaged'
      ? previous?.credential
      : (next?.credential ?? previous?.credential)
  if (credential?.kind === 'managed' || credential?.kind === 'dsh-ref') {
    diffs.push({
      path: credential.path,
      private: true,
      text:
        next && next.credential.kind !== 'unmanaged'
          ? '凭据内容不展示。先保存新的 Monica 私有凭据，再发布引用；旧凭据仍被引用时保留。'
          : '凭据内容不展示。仅移除不再被接入或恢复配置引用的 Monica 凭据。'
    })
  }
  return diffs
}
