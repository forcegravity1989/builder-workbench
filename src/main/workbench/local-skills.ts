import { lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import {
  declaredSkillMetadata,
  summarizeSkillMarkdown
} from '../../shared/skills/discovery/skill-metadata'
import type { LocalSkill } from '../../shared/workbench/local-skills'
import { stablePathId } from '../skills/discovery/skill-discovery-classification'
import { clearSkillRootScanCache, discoverSkills } from '../skills/discovery/skill-native-discovery'
import { runSkillCandidateTasks } from '../skills/filesystem/skill-candidate-concurrency'
import { loadWindowsNativeRegistry } from '../windows/windows-native-registry'
import { copyLocalSkillFiles } from './local-skills-copy'

type Root = { source: LocalSkill['source']; path: string }
const networkSkills = join('sdk_config', '.agent-sdk', 'skills')
type CatalogOptions = Pick<Parameters<typeof discoverSkills>[0], 'repos' | 'providerRootOverrides'>
let options: () => Promise<CatalogOptions> = async () => ({})

// Use the same host repositories and relocated provider homes as Settings, never renderer paths.
export function configureSkillCatalog(read: typeof options): void {
  options = read
}

// Check each component before descending. A relocated home can itself be a junction.
async function checkDirectory(path: string, create = false): Promise<void> {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) {
    throw new Error('仅支持本机技能目录')
  }
  let current = parse(path).root
  for (const name of relative(current, path).split(sep)) {
    current = join(current, name)
    const stat = await lstat(current).catch(async (error: NodeJS.ErrnoException) => {
      if (!create || error.code !== 'ENOENT') {
        throw error
      }
      await mkdir(current)
      return lstat(current)
    })
    if (!stat.isDirectory()) {
      throw new Error('不支持链接目录')
    }
  }
}

async function folders(root: string): Promise<string[]> {
  await checkDirectory(root)
  return (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
}

async function networkBundles(): Promise<Set<string> | undefined> {
  const registry = loadWindowsNativeRegistry()
  for (const hive of [registry.HK.CU, registry.HK.LM]) {
    const install = registry.getRegistryKey(
      hive,
      'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GTS-Network-Agent'
    )?.InstallLocation?.value
    if (typeof install === 'string' && isAbsolute(install)) {
      const names = await folders(join(install, 'resources', networkSkills))
      return new Set(names.map((name) => name.toLowerCase()))
    }
  }
  return undefined
}

async function candidate(
  root: Root,
  directory: string,
  bundles?: Set<string>
): Promise<LocalSkill | null> {
  const path = join(root.path, directory)
  const file = join(path, 'SKILL.md')
  const stat = await lstat(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) {
    return null
  }
  const markdown = await readFile(file, 'utf8')
  const declared = declaredSkillMetadata(markdown)
  const metadata = declared ?? summarizeSkillMarkdown(markdown)
  return {
    name: metadata.name ?? directory,
    description: metadata.description ?? '',
    path,
    source: root.source,
    sourceKind: 'home',
    rootPath: root.path,
    bundled: !!bundles?.has(directory.toLowerCase()),
    id: stablePathId(await realpath(file))
  }
}

export async function networkLocalSkills(): Promise<LocalSkill[]> {
  if (process.platform !== 'win32' || !process.env.APPDATA) {
    return []
  }
  const root: Root = {
    source: 'network',
    path: join(process.env.APPDATA, 'gts-network-agent-electron', networkSkills)
  }
  const names = await folders(root.path).catch(() => [])
  if (!names.length) {
    return []
  }
  const bundles = await networkBundles().catch(() => undefined)
  const tasks = names.map((name) => () => candidate(root, name, bundles).catch(() => null))
  return (await runSkillCandidateTasks(tasks)).filter((skill) => skill !== null)
}

async function scan(refresh = false) {
  const [native, network] = await Promise.all([
    options().then((nativeOptions) => discoverSkills({ ...nativeOptions, refresh })),
    networkLocalSkills()
  ])
  const roots = new Map(native.sources.map((root) => [root.path, root]))
  const skills = native.skills.map((item): LocalSkill => {
    const root = roots.get(item.rootPath)
    return {
      id: item.id,
      name: item.name,
      description: item.description ?? '',
      source: root?.owner ?? 'agent-skills',
      sourceKind: item.sourceKind,
      readers: root?.readers,
      rootPath: item.rootPath,
      path: item.directoryPath,
      bundled: item.sourceKind === 'bundled'
    }
  })
  const ids = new Set(skills.map((skill) => skill.id))
  return {
    skills: [...network.filter((skill) => !ids.has(skill.id)), ...skills],
    sources: native.sources
  }
}

let discovery: Promise<LocalSkill[]> | undefined
export function listLocalSkills(): Promise<LocalSkill[]> {
  return (discovery ??= scan()
    .then((result) => result.skills)
    .finally(() => {
      discovery = undefined
    }))
}

export async function resolveCandidate(skills: LocalSkill[], id: string): Promise<LocalSkill> {
  const skill = skills.find((item) => item.id === id)
  if (!skill) {
    throw new Error('技能来源失效，请重新选择')
  }
  await checkDirectory(skill.path)
  const file = join(skill.path, 'SKILL.md')
  const stat = await lstat(file)
  if (!stat.isFile() || stat.nlink !== 1 || stablePathId(await realpath(file)) !== id) {
    throw new Error('技能入口已变化或是链接，请重新选择')
  }
  return skill
}

// Multiple windows can request different directories declaring the same skill name.
let imports = Promise.resolve()
export function importLocalSkill(id: string, target: 'claude' | 'codex'): Promise<void> {
  const task = imports.then(() => importOne(id, target))
  imports = task.catch(() => undefined)
  return task
}

async function importOne(id: string, target: 'claude' | 'codex'): Promise<void> {
  const { skills, sources } = await scan(true)
  const skill = await resolveCandidate(skills, id)
  // Orca installs Codex skills into the canonical shared root and also reads the legacy one.
  const source = target === 'codex' ? 'agent-skills' : 'claude'
  const root = sources.find(
    (item) => item.id === (target === 'codex' ? 'home-agents' : 'home-claude')
  )
  if (!root) {
    throw new Error('找不到目标技能目录')
  }
  const name = basename(skill.path)
  if (
    skills.some(
      (item) =>
        item.sourceKind === 'home' &&
        item.readers !== 'borrowers' &&
        (item.source === source || item.source === target) &&
        (item.name.toLowerCase() === skill.name.toLowerCase() ||
          basename(item.path).toLowerCase() === name.toLowerCase())
    )
  ) {
    throw new Error('目标已有同名技能，保留原件')
  }
  const destination = join(root.path, name)
  const nested = relative(skill.path, destination)
  if (
    dirname(destination) !== root.path ||
    (!isAbsolute(nested) && nested.split(sep)[0] !== '..')
  ) {
    throw new Error('目标目录与来源重叠')
  }
  await checkDirectory(root.path, true).catch(() => {
    throw new Error('请检查目标目录权限或链接')
  })
  await copyLocalSkillFiles(skill.path, destination)
  clearSkillRootScanCache()
}
