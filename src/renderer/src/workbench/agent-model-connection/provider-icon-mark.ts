import { getDomainWithoutSuffix } from 'tldts'
import type {
  ProviderEndpoint,
  ProviderIcon
} from '../../../../shared/workbench/agent-model-connection'

export type ProviderIconFields = { name: string; endpoints: readonly ProviderEndpoint[] }
export const DEFAULT_PROVIDER_ICON: ProviderIcon = { kind: 'default' }
const HUES = [8, 36, 58, 95, 154, 192, 221, 265, 304, 336]

function domainLabel(address: string | undefined): string {
  try {
    const input = address?.trim() ?? ''
    const url = new URL(input)
    return ['http:', 'https:'].includes(url.protocol)
      ? (getDomainWithoutSuffix(input)?.normalize('NFC') ?? '')
      : ''
  } catch {
    return ''
  }
}

function initials(source: string): string {
  const first = source.match(/[\p{Script=Han}\p{Script=Latin}]/u)?.[0]
  if (!first || /\p{Script=Han}/u.test(first)) {
    return first ?? ''
  }
  const [firstWord = '', secondWord] = source.match(/\p{Script=Latin}+/gu) ?? []
  const letters = [...firstWord].slice(0, secondWord ? 1 : 2)
  if (secondWord) {
    letters.push(...[...secondWord].slice(0, 1))
  }
  return [...letters.join('').toUpperCase()].slice(0, 2).join('')
}

export function generatedProviderMark(
  icon: ProviderIcon | undefined,
  { name, endpoints }: ProviderIconFields
) {
  if (icon?.kind !== 'generated') {
    return null
  }
  let source = name.trim().normalize('NFC')
  let text = initials(source)
  if (!text) {
    source = domainLabel(endpoints.find(({ protocol }) => protocol === icon.protocol)?.baseUrl)
    text = initials(source)
  }
  if (!text) {
    return null
  }
  let hash = 2166136261
  for (const character of source) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 16777619)
  }
  return { text, hue: HUES[(hash >>> 0) % HUES.length]! }
}
