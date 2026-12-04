import { describe, expect, it } from 'vitest'
import { duplicateNameOrdinals, type DisambiguableBot } from './bot-name-disambiguation'

function bot(key: string, name: string, createdAt: number): DisambiguableBot {
  return { key, name, createdAt }
}

describe('duplicateNameOrdinals', () => {
  it('marks nothing when every name is unique', () => {
    const ordinals = duplicateNameOrdinals([bot('a', 'Monica', 1), bot('b', 'Sam', 2)])
    expect(ordinals.size).toBe(0)
  })

  it('numbers the newer of two same-named bots, leaving the oldest bare', () => {
    const ordinals = duplicateNameOrdinals([
      bot('newer', 'Monica', 200),
      bot('older', 'Monica', 100)
    ])
    expect(ordinals.get('older')).toBeUndefined()
    expect(ordinals.get('newer')).toBe(2)
  })

  it('numbers by age, not by the order the caller lists them', () => {
    const ordinals = duplicateNameOrdinals([
      bot('c', 'Monica', 300),
      bot('a', 'Monica', 100),
      bot('b', 'Monica', 200)
    ])
    expect(ordinals.get('a')).toBeUndefined()
    expect(ordinals.get('b')).toBe(2)
    expect(ordinals.get('c')).toBe(3)
  })

  it('groups names ignoring case and surrounding spaces', () => {
    const ordinals = duplicateNameOrdinals([bot('a', 'Monica', 1), bot('b', '  monica ', 2)])
    expect(ordinals.get('a')).toBeUndefined()
    expect(ordinals.get('b')).toBe(2)
  })

  it('keeps unique names apart from a shared one', () => {
    const ordinals = duplicateNameOrdinals([
      bot('m1', 'Monica', 1),
      bot('m2', 'Monica', 2),
      bot('s', 'Sam', 3)
    ])
    expect(ordinals.get('s')).toBeUndefined()
    expect(ordinals.get('m2')).toBe(2)
  })

  it('breaks a tie in age by key so the number is stable', () => {
    const first = duplicateNameOrdinals([bot('b', 'Monica', 5), bot('a', 'Monica', 5)])
    const again = duplicateNameOrdinals([bot('a', 'Monica', 5), bot('b', 'Monica', 5)])
    expect(first.get('b')).toBe(2)
    expect(again.get('b')).toBe(2)
    expect(first.get('a')).toBeUndefined()
  })
})
