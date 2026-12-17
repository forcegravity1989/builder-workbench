import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { createTwoFilesPatch } from 'diff'
import { applyEdits, type Node } from 'jsonc-parser'
import type { ModelConnectionDiff } from '../../../shared/workbench/agent-model-connection'
import type { AppliedConnection } from './connection-journal'
import { parseNativeConfig } from './native-config'

const secretField = /(?:key|token|secret|password|authorization|credential|cookie)/iu

function redact(text: string | null, entry?: AppliedConnection, secrets: string[] = []): string {
  if (text === null) {
    return ''
  }
  let result = text
  try {
    const edits: { offset: number; length: number; content: string }[] = []
    const visit = (node: Node, sensitive = false) => {
      if (node.type === 'property') {
        const key = String(node.children?.[0]?.value)
        const value = node.children?.[1]
        if (value) {
          visit(value, sensitive || secretField.test(key))
        }
        return
      }
      if (sensitive && node.type === 'string') {
        const value = String(node.value)
        const reference = /^\{(?:file|env):[^{}]+\}$/u.test(value)
        if (!reference && value) {
          secrets.push(value)
        }
        const credentialField =
          entry?.credential.kind === 'settings'
            ? `env.${entry.credential.field ?? 'ANTHROPIC_AUTH_TOKEN'}`
            : null
        const managed =
          entry?.credential.kind === 'settings' &&
          value === entry.fields.find(({ path }) => path.join('.') === credentialField)?.after
        edits.push({
          offset: node.offset,
          length: node.length,
          content: JSON.stringify(
            reference
              ? value
              : managed
                ? `<Monica 凭据版本 ${entry.summary.appliedRevision}，已隐藏>`
                : '<原生凭据，已隐藏>'
          )
        })
      } else {
        node.children?.forEach((child) => visit(child, sensitive))
      }
    }
    visit(parseNativeConfig(text).root)
    result = applyEdits(text, edits)
  } catch {
    const document = parseDocument(text, { prettyErrors: false, logLevel: 'silent' })
    if (document.errors.length || document.warnings.length) {
      return '<无法安全生成脱敏差异>'
    }
    const edits: { offset: number; length: number; content: string }[] = []
    const visitYaml = (node: unknown, sensitive = false): void => {
      if (isMap(node)) {
        for (const pair of node.items) {
          visitYaml(
            pair.value,
            sensitive || secretField.test(String(isScalar(pair.key) ? pair.key.value : pair.key))
          )
        }
      } else if (isSeq(node)) {
        node.items.forEach((item) => visitYaml(item, sensitive))
      } else if (sensitive && isScalar(node) && node.range) {
        if (typeof node.value === 'string' && node.value) {
          secrets.push(node.value)
        }
        edits.push({
          offset: node.range[0],
          length: node.range[1] - node.range[0],
          content: '"<原生凭据，已隐藏>"'
        })
      }
    }
    visitYaml(document.contents)
    result = applyEdits(text, edits)
  }
  for (const secret of secrets) {
    result = result.replaceAll(secret, '<凭据，已隐藏>')
  }
  return result.replace(/(?:sk-[A-Za-z0-9_-]+|Bearer\s+[A-Za-z0-9._~+/-]+)/giu, '<凭据，已隐藏>')
}

export function nativeConnectionDiffs(
  path: string,
  before: string | null,
  after: string | null,
  previous: AppliedConnection | undefined,
  next: AppliedConnection | null
): ModelConnectionDiff[] {
  const secrets: string[] = []
  let left = redact(before, previous, secrets)
  let right = redact(after, next ?? undefined, secrets)
  for (const secret of secrets) {
    left = left.replaceAll(secret, '<凭据，已隐藏>')
    right = right.replaceAll(secret, '<凭据，已隐藏>')
  }
  const diffs: ModelConnectionDiff[] = [
    {
      path,
      text: createTwoFilesPatch(
        path,
        path,
        left,
        right,
        '当前配置',
        next ? '应用后配置' : '解除后配置',
        { context: 3 }
      )
    }
  ]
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
