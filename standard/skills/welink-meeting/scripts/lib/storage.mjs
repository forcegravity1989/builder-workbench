import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { userDataRoot, validateProfile } from './core.mjs'

function profileId(value) {
  const id = String(value || '').trim()
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new Error('配置 ID 只能包含字母、数字、点、下划线和短横线')
  }
  return id
}

export function profilePath(id, { dataRoot = userDataRoot() } = {}) {
  return join(dataRoot, 'profiles', `${profileId(id)}.json`)
}

export async function saveProfile(profile, options = {}) {
  validateProfile(profile, { allowDraft: profile.status === 'draft' })
  const path = profilePath(profile.id, options)
  await mkdir(join(path, '..'), { recursive: true })
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(profile, null, 2)}\n`, 'utf8')
  await rename(temp, path)
  return path
}

export async function loadProfile(id, options = {}) {
  const path = profilePath(id, options)
  const profile = JSON.parse(await readFile(path, 'utf8'))
  validateProfile(profile, { allowDraft: true })
  return profile
}
