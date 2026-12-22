// Verify only the archives needed by this template before writing any selected skills.
import { brotliDecompressSync } from 'node:zlib'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { BOT_OWN_SKILLS_FOLDER } from '../../shared/bots/bot-package'
import type { BotTemplateBundleSkill } from '../../shared/bots/bot-templates'
import type { SkillBundleEntry } from '../../shared/skills/packages/skill-bundle-manifest'
import meeting from '../../shared/workbench/meeting-skill-package.json'
import projectBot from '../../shared/workbench/project-bot-skill-package.json'
import { extractSkillBundleArchive } from '../skills/bundle-archive/skill-bundle-extraction'
import { botHomeFolder, type BotHomeFilesystem } from './bot-home'

export async function installBundleSkills(
  filesystem: BotHomeFilesystem,
  botsRoot: () => string,
  bot: Bot,
  topics: readonly BotTemplateBundleSkill[]
): Promise<void> {
  if (topics.length === 0) {
    return
  }
  const work = await mkdtemp(join(tmpdir(), 'bw-bot-skill-'))
  try {
    const selected = new Set(topics)
    const pending: { topic: BotTemplateBundleSkill; skill: SkillBundleEntry; directory: string }[] =
      []
    for (const bundle of new Set(
      topics.map((topic) => (topic === 'welink-meeting' ? meeting : projectBot))
    )) {
      const base = join(work, bundle.package.packageId)
      const archivePath = `${base}.tar.gz`
      await writeFile(
        archivePath,
        brotliDecompressSync(Buffer.from(bundle.archiveBrotliBase64, 'base64'))
      )
      const extracted = await extractSkillBundleArchive({
        archivePath,
        destinationDirectory: base,
        expectedArchiveSha256: bundle.package.archiveSha256,
        expectedBundleDigest: bundle.package.bundleDigest,
        expectedPackageId: bundle.package.packageId,
        expectedVersionId: bundle.package.versionId
      })
      for (const topic of selected) {
        const skill = extracted.manifest.skills.find((entry) => entry.name === topic)
        if (skill) {
          pending.push({ topic, skill, directory: extracted.skillsDirectory })
          selected.delete(topic)
        }
      }
    }
    if (selected.size) {
      throw new Error(`Missing Monica skills: ${[...selected].join(', ')}`)
    }
    const home = botHomeFolder(bot, botsRoot())
    for (const { topic, skill, directory } of pending) {
      for (const file of skill.files) {
        const bytes = await readFile(join(directory, topic, ...file.path.split('/')))
        const target = join(home, BOT_OWN_SKILLS_FOLDER, topic, ...file.path.split('/'))
        await filesystem.makeDirectory(dirname(target))
        await filesystem.writeBytes(target, bytes)
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
