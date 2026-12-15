import { lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import {
  declaredSkillMetadata,
  summarizeSkillMarkdown
} from '../../shared/skills/discovery/skill-metadata'
import type { LocalSkill } from '../../shared/workbench/local-skills'
import { stablePathId } from '../skills/discovery/skill-discovery-classification'
import { buildSkillDiscoverySources } from '../skills/discovery/skill-discovery-sources'
import { clearSkillRootScanCache } from '../skills/discovery/skill-native-discovery'
import { runSkillCandidateTasks } from '../skills/filesystem/skill-candidate-concurrency'
import { checkSkillPackageShape } from '../skills/package-archive/skill-package-identity'
import { loadWindowsNativeRegistry } from '../windows/windows-native-registry'
import { containsPrivateFiles, copyLocalSkillFiles } from './local-skills-copy'

type Root = { source: LocalSkill['source']; path: string }
const networkSkills = join('sdk_config', '.agent-sdk', 'skills')
const privateReason = '含本机配置或私有数据，不能直接链接到 Bot'
const fixedPath =
  /(?:^|[\s"'(\x60])(?:[a-z]:[\\/]|(?:~|\$HOME|%USERPROFILE%)[\\/]\.(?:claude|codex|agent-sdk)[\\/]|\/(?:Users|home)\/)/im

function roots(): Root[] {
  const sources: Record<string, LocalSkill['source']> = {
    'home-claude': 'claude',
    'home-codex': 'codex',
    'home-agents': 'agent-skills'
  }
  const result = buildSkillDiscoverySources({ includeCwd: false }).flatMap(({ id, path }) =>
    sources[id] ? [{ source: sources[id], path }] : []
  )
  if (process.platform === 'win32' && process.env.APPDATA) {
    result.unshift({
      source: 'network',
      path: join(process.env.APPDATA, 'gts-network-agent-electron', networkSkills)
    })
  }
  return result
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
  if (!metadata.name && !metadata.description) {
    return null
  }
  const bundled = !!bundles?.has(directory.toLowerCase())
  const skill: LocalSkill = {
    name: metadata.name ?? directory,
    description: metadata.description ?? '',
    path,
    source: root.source,
    bundled,
    id: stablePathId(await realpath(file))
  }
  if (fixedPath.test(markdown)) {
    skill.blocked = '依赖本机固定路径，请先适配'
  } else {
    const warnings: string[] = []
    if (!declared) {
      warnings.push('缺少规范的名称或描述，复制后可能无法识别')
    }
    if (root.source === 'network' && !bundles) {
      warnings.push('未能核对是否随工作台提供')
    }
    if (await containsPrivateFiles(path)) {
      warnings.push('不复制本机配置或私有数据，使用前请重新配置')
      skill.botBlocked = privateReason
    } else if (!declared) {
      skill.botBlocked = 'Bot 无法识别技能名称或描述'
    }
    if (warnings.length) {
      skill.warning = warnings.join('。')
    }
  }
  return skill
}

async function scan(): Promise<LocalSkill[]> {
  const tasks: (() => Promise<LocalSkill | null>)[] = []
  for (const root of roots()) {
    const names = await folders(root.path).catch(() => [])
    if (!names.length) {
      continue
    }
    const bundles =
      root.source === 'network' ? await networkBundles().catch(() => undefined) : undefined
    for (const name of names) {
      tasks.push(() => candidate(root, name, bundles).catch(() => null))
    }
  }
  return (await runSkillCandidateTasks(tasks)).filter((skill) => skill !== null)
}

let discovery: Promise<LocalSkill[]> | undefined
export function listLocalSkills(): Promise<LocalSkill[]> {
  return (discovery ??= scan().finally(() => {
    discovery = undefined
  }))
}

export async function resolveCandidate(
  skills: LocalSkill[],
  id: string,
  use: 'bot' | 'copy' = 'bot'
): Promise<LocalSkill> {
  const skill = skills.find((item) => item.id === id)
  if (!skill) {
    throw new Error('技能来源失效，请重新选择')
  }
  if (use === 'copy' && skill.bundled) {
    throw new Error('工作台随附技能仅支持 Bot 原地引用')
  }
  if (skill.blocked) {
    throw new Error(skill.blocked)
  }
  if (use === 'bot' && skill.botBlocked) {
    throw new Error(skill.botBlocked)
  }
  // A Bot mounts the entire source. Unlike a copy, it cannot omit private files.
  let sensitive = false
  try {
    await checkDirectory(skill.path)
    sensitive = use === 'bot' && (await containsPrivateFiles(skill.path))
    await checkSkillPackageShape(skill.path, undefined, async (folder) => {
      if (use === 'bot' && (await containsPrivateFiles(folder))) {
        sensitive = true
      }
      return false
    })
  } catch {
    throw new Error('技能包不可读、包含链接或超出大小限制')
  }
  if (sensitive) {
    throw new Error(privateReason)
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
  const skills = await scan()
  const skill = await resolveCandidate(skills, id, 'copy')
  // Orca installs Codex skills into the canonical shared root and also reads the legacy one.
  const source = target === 'codex' ? 'agent-skills' : 'claude'
  const root = roots().find((item) => item.source === source)
  if (!root) {
    throw new Error('找不到目标技能目录')
  }
  const name = basename(skill.path)
  if (
    skills.some(
      (item) =>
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
