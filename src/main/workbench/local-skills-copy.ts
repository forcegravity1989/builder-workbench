import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

// Copy the user-selected directory intact, including dotfiles. Never follow links out of it.
async function copyAssets(source: string, destination: string, root = true): Promise<void> {
  for (const name of await readdir(source)) {
    if (root && name === 'SKILL.md') {
      continue
    }
    const from = join(source, name)
    const to = join(destination, name)
    const stat = await lstat(from)
    if (stat.isDirectory()) {
      await mkdir(to)
      await copyAssets(from, to, false)
    } else if (stat.isFile() && stat.nlink === 1) {
      await copyFile(from, to, constants.COPYFILE_EXCL)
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
  } catch (error) {
    await rm(destination, { recursive: true, force: true }).catch(() => {
      throw new Error('复制失败，目标目录有残留，请手动检查')
    })
    if (error instanceof Error && error.message === '不支持链接或特殊文件') {
      throw error
    }
    throw new Error('复制失败，请检查来源文件和目标目录权限')
  }
}
