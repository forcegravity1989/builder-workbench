import { lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { BOT_OWN_SKILLS_FOLDER } from '../../shared/bots/bot-package'
import {
  COMMON_WELINK_SKILLS,
  botTemplate,
  isBotTemplateBundleSkill,
  type BotTemplateBundleSkill
} from '../../shared/bots/bot-templates'
import history from '../../shared/workbench/bot-skill-digests.json'
import { isWorkbenchProduct } from '../startup/workbench-product'
import { botHomeFolder, localBotHomeFilesystem } from './bot-home'
import { digestSkillTree } from './bot-skill-copy-tree'
import { installBundleSkills, WELINK_INITIALIZED } from './bot-template-bundle-skills'

const pending = new Map<string, Promise<void>>()

async function directory(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null))?.isDirectory() === true
}

async function digest(path: string): Promise<string | undefined> {
  if (!(await directory(path))) {
    return
  }
  const tree = await digestSkillTree(path, { allowSkippedLinks: false })
  return tree.status === 'ok' ? tree.digest : undefined
}

async function missing(path: string): Promise<boolean> {
  return lstat(path).then(
    () => false,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return true
      }
      throw error
    }
  )
}

async function refresh(home: string, topics: BotTemplateBundleSkill[]): Promise<void> {
  const skills = join(home, BOT_OWN_SKILLS_FOLDER)
  if (!(await directory(home))) {
    return
  }
  const marker = join(home, WELINK_INITIALIZED)
  const initialize = await missing(marker)
  if (initialize && (await missing(skills))) {
    await mkdir(skills)
  }
  if (!(await directory(skills))) {
    return
  }
  // A killed process may have moved the original but not yet installed the
  // replacement. A completed swap no longer has a staged replacement.
  for (const entry of await readdir(home, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\.monica-upgrade-[a-zA-Z0-9]{6}$/.test(entry.name)) {
      continue
    }
    const stage = join(home, entry.name)
    const stagedSkills = join(stage, BOT_OWN_SKILLS_FOLDER)
    if (!(await directory(stagedSkills))) {
      continue
    }
    for (const topic of topics) {
      const target = join(skills, topic)
      const previous = join(stage, topic)
      if (
        (await missing(target)) &&
        (await directory(previous)) &&
        (await directory(join(stagedSkills, topic))) &&
        history[topic].includes((await digest(previous)) ?? '')
      ) {
        await rename(previous, target)
      }
    }
  }
  const names = new Set(await readdir(skills))
  const upgrades = new Map<BotTemplateBundleSkill, string>()
  for (const topic of topics) {
    const known = history[topic]
    if (!names.has(topic) || known.length < 2) {
      continue
    }
    const installed = await digest(join(skills, topic))
    if (installed && installed !== known.at(-1) && known.includes(installed)) {
      upgrades.set(topic, installed)
    }
  }
  // Old homes have no selection history. Seed once so later deletions persist.
  const additions = initialize ? COMMON_WELINK_SKILLS.filter((topic) => !names.has(topic)) : []
  if (!upgrades.size && !additions.length) {
    if (initialize) {
      await localBotHomeFilesystem.writeText(marker, '', { exclusive: true })
    }
    return
  }

  // Stage on the same volume, outside the agent's skill search path.
  const stage = await mkdtemp(join(home, '.monica-upgrade-'))
  let preserve = false
  try {
    await installBundleSkills(localBotHomeFilesystem, stage, [...additions, ...upgrades.keys()])
    for (const topic of additions) {
      const target = join(skills, topic)
      if (!(await directory(home)) || !(await directory(skills))) {
        return
      }
      if (await missing(target)) {
        await rename(join(stage, BOT_OWN_SKILLS_FOLDER, topic), target)
      }
    }
    if (initialize) {
      await localBotHomeFilesystem.writeText(marker, '', { exclusive: true })
    }
    for (const [topic, expected] of upgrades) {
      const next = join(stage, BOT_OWN_SKILLS_FOLDER, topic)
      const target = join(skills, topic)
      const previous = join(stage, topic)
      if ((await digest(next)) !== history[topic].at(-1)) {
        continue
      }
      if (
        !(await directory(home)) ||
        !(await directory(skills)) ||
        (await digest(target)) !== expected
      ) {
        continue
      }
      await rename(target, previous)
      preserve = true
      try {
        // Recheck the moved tree so a concurrent local edit also wins.
        if ((await digest(previous)) !== expected) {
          continue
        }
        await rename(next, target)
        preserve = false
      } finally {
        if (preserve) {
          await rename(previous, target)
          preserve = false
        }
      }
    }
  } finally {
    // Never remove a displaced original if restoring it failed.
    if (!preserve) {
      await rm(stage, { recursive: true, force: true })
    }
  }
}

export async function upgradeBundleSkills(bot: Bot, root?: string): Promise<void> {
  if (
    !isWorkbenchProduct() ||
    bot.sharedFrom ||
    bot.importedFrom ||
    !bot.folder ||
    basename(bot.folder) !== bot.folder ||
    ['.', '..'].includes(bot.folder)
  ) {
    return
  }
  const topics = [
    ...COMMON_WELINK_SKILLS,
    ...(botTemplate(bot.templateId)?.skills.filter(isBotTemplateBundleSkill) ?? [])
  ]
  const home = botHomeFolder(bot, root)
  const active = pending.get(home)
  if (active) {
    return active
  }
  const task = refresh(home, topics)
  pending.set(home, task)
  try {
    await task
  } finally {
    pending.delete(home)
  }
}
