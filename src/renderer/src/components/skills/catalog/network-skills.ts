import type { LocalSkill } from '../../../../../shared/workbench/local-skills'
import type {
  SkillDiscoveryResult,
  DiscoveredSkill,
  SkillDiscoverySource
} from '../../../../../shared/skills/discovery/skills'

export const NETWORK_LABEL = '网络智能体工作台'

// Renderer-only provenance. External rows must never enter native deletion, including bulk selection.
export function isNetworkEntry(entry: DiscoveredSkill | SkillDiscoverySource): boolean {
  return 'networkSkill' in entry && entry.networkSkill === true
}

export function withNetworkSkills(
  native: SkillDiscoveryResult,
  local: LocalSkill[]
): SkillDiscoveryResult {
  const ids = new Set(native.skills.map((skill) => skill.id))
  const roots = new Set(native.sources.map((source) => source.path))
  const skills = [...native.skills]
  const sources = [...native.sources]
  for (const item of local) {
    if (item.source !== 'network' || ids.has(item.id)) {
      continue
    }
    ids.add(item.id)
    if (!roots.has(item.rootPath)) {
      roots.add(item.rootPath)
      const source = {
        networkSkill: true,
        id: `network:${item.rootPath}`,
        path: item.rootPath,
        label: NETWORK_LABEL,
        owner: null,
        sourceKind: item.sourceKind,
        providers: [],
        exists: true
      }
      sources.push(source)
    }
    const skill = {
      networkSkill: true,
      id: item.id,
      name: item.name,
      description: item.description || null,
      rootPath: item.rootPath,
      directoryPath: item.path,
      skillFilePath: `${item.path}\\SKILL.md`,
      sourceLabel: NETWORK_LABEL,
      sourceKind: item.sourceKind,
      providers: [],
      installed: true,
      updatedAt: null
    }
    skills.push(skill)
  }
  return { ...native, sources, skills }
}
