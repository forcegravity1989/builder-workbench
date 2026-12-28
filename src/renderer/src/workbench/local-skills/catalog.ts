import { skillAgentLabel, SHARED_SKILL_AGENT } from '@/components/skills/catalog/skill-agent-filter'
import { useMemo, useEffect, useState, useSyncExternalStore } from 'react'
import type { LocalSkill } from '../../../../shared/workbench/local-skills'
export type { LocalSkill }
export function sourceLabel(source: LocalSkill['source']) {
  return skillAgentLabel(source === 'agent-skills' ? SHARED_SKILL_AGENT : source)
}
const key = 'monica.localSkillFavorites'
function subscribe(update: () => void) {
  window.addEventListener(key, update)
  window.addEventListener('storage', update)
  return () => {
    window.removeEventListener(key, update)
    window.removeEventListener('storage', update)
  }
}
function snapshot() {
  return localStorage.getItem(key)
}
function parse(raw: string | null): Set<string> {
  try {
    return new Set(JSON.parse(raw ?? '[]'))
  } catch {
    return new Set()
  }
}
export function useFavorites() {
  const raw = useSyncExternalStore(subscribe, snapshot)
  return useMemo(() => {
    const saved = parse(raw)
    const normalize = (path: string) => path.replaceAll('\\', '/')
    return {
      has: (path: string) => saved.has(normalize(path)),
      toggle: (path: string) => {
        const next = parse(snapshot())
        const id = normalize(path)
        if (!next.delete(id)) {
          next.add(id)
        }
        localStorage.setItem(key, JSON.stringify([...next]))
        window.dispatchEvent(new Event(key))
      }
    }
  }, [raw])
}
export function matches(skill: LocalSkill, query: string) {
  return [skill.name, skill.description, sourceLabel(skill.source), skill.path.split(/[\\/]/).pop()]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase())
}
export function useCatalog(open: boolean) {
  const [items, setItems] = useState<LocalSkill[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [generation, reload] = useState(0)
  useEffect(() => {
    if (!open) {
      return
    }
    let active = true
    setLoading(true)
    setError('')
    setItems([])
    void window.api.localSkills
      .list()
      .then(
        (rows) => {
          if (active) {
            setItems(rows)
          }
        },
        () => {
          if (active) {
            setError('读取本机技能失败，请重试。')
          }
        }
      )
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [open, generation])
  return { items, error, loading, retry: () => reload((x) => x + 1) }
}
