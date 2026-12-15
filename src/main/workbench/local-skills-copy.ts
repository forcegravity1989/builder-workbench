import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

// Copy distributable assets only. A live install can also contain local credentials,
// meeting data or running daemon state that must never travel with the skill.
const assetFolders = new Set(['scripts', 'templates', 'references', 'assets', 'agents', 'lib'])
const privateName =
  /(?:^|[._-])(?:secrets?|tokens?|credentials?|passwords?|cookies?|auth|private|id_rsa|node_modules|__pycache__|logs?|cache|backup|state)(?:[._-]|$)|(?:^|[._-])sessions?(?:[.]|$)|(?:^|\.)(?:env|pem|pfx|key|kdbx|sqlite3?|db)(?:\.|$)|^config\.(?:json|ya?ml|toml|ini)$/i
const assetFile =
  /\.(?:md|txt|sh|bash|zsh|ps1|py|rb|pl|[cm]?[jt]s|tsx?|jsx|html|css|svg|png|jpe?g|webp|woff2?|template|example|tmpl)$/i

function isPrivate(name: string): boolean {
  return privateName.test(name) && !/^(?:config)?\.env\.(?:example|template|tmpl)$/i.test(name)
}

export async function containsPrivateFiles(directory: string): Promise<boolean> {
  return (await readdir(directory)).some(isPrivate)
}

async function copyAssets(source: string, destination: string, folder = ''): Promise<void> {
  for (const name of await readdir(source)) {
    if (name.startsWith('.') || isPrivate(name) || name.toLowerCase() === 'skill.md') {
      continue
    }
    const from = join(source, name)
    const to = join(destination, name)
    const stat = await lstat(from)
    if (stat.isDirectory()) {
      if (!folder && !assetFolders.has(name)) {
        continue
      }
      await mkdir(to)
      await copyAssets(from, to, folder || name)
    } else if (stat.isFile() && stat.nlink === 1) {
      if (
        assetFile.test(name) ||
        (!folder && name === '_meta.json') ||
        (folder === 'templates' && /\.(?:json|ya?ml|toml)$/i.test(name)) ||
        (folder === 'agents' && name === 'openai.yaml')
      ) {
        await copyFile(from, to, constants.COPYFILE_EXCL)
      }
    } else {
      throw new Error('不支持链接或特殊文件')
    }
  }
}

export async function copyLocalSkillFiles(source: string, destination: string): Promise<void> {
  try {
    await mkdir(destination)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('目标已存在，保留原件')
    }
    throw new Error('无法创建目标技能目录，请检查权限')
  }
  try {
    await copyAssets(source, destination)
    // Publish the entry point last so discovery cannot advertise an incomplete copy.
    await copyFile(join(source, 'SKILL.md'), join(destination, 'SKILL.md'), constants.COPYFILE_EXCL)
  } catch {
    await rm(destination, { recursive: true, force: true }).catch(() => {
      throw new Error('复制失败，目标目录有残留，请手动检查')
    })
    throw new Error('复制失败，请检查来源文件和目标目录权限')
  }
}
