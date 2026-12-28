import { text as publicText } from './project-documents.mjs'
import { ShareError } from './errors.mjs'

export const projectIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const commitPattern = /^[0-9a-f]{40}$/
export const manifestPath = '.bw/repositories.json'

export function requireInput(ok) {
  if (!ok) {
    throw new ShareError(400, 'invalid_project', 'Invalid project data.')
  }
}

export function projectName(value) {
  requireInput(publicText(value) && value.trim() && value.length <= 128 && !/\p{Cc}/u.test(value))
  return value.trim()
}

function readJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    throw new ShareError(400, 'invalid_material', 'Expected a JSON document.')
  }
}

export function readManifest(raw) {
  const data = readJson(raw)
  requireInput(data?.schema_version === 1 && Object.keys(data).length === 3)
  const name = projectName(data.name)
  const repos = data.repositories
  requireInput(Array.isArray(repos) && repos.length >= 2 && repos.length <= 100)
  const keys = new Set()
  for (const repo of repos) {
    // Store only normalized identities. In particular a clone URL can contain credentials.
    requireInput(
      typeof repo === 'string' &&
        repo.length <= 512 &&
        /^[a-zA-Z0-9][-a-zA-Z0-9.]*(:\d+)?(\/[\p{L}\p{N}_-][\p{L}\p{N}._-]*){2,}$/u.test(repo)
    )
    keys.add(repo.toLowerCase())
  }
  requireInput(keys.size === repos.length)
  return { name, repositories: repos }
}

export function validatePublication(body) {
  requireInput(
    body && typeof body.operationId === 'string' && projectIdPattern.test(body.operationId)
  )
  requireInput(
    body.base === null || (typeof body.base === 'string' && commitPattern.test(body.base))
  )
  requireInput(body.files && typeof body.files === 'object' && !Array.isArray(body.files))
  const files = Object.entries(body.files)
  const snapshot = Object.hasOwn(body.files, '.bw/metrics/snapshots/project.json')
  requireInput(
    snapshot
      ? files.length === 2 && Object.hasOwn(body.files, '.bw/metrics.toml')
      : files.length === 1
  )
  if (body.base === null) {
    requireInput(Object.hasOwn(body.files, manifestPath))
  }
  if (Buffer.byteLength(JSON.stringify(body)) > 2 * 1024 * 1024) {
    throw new ShareError(413, 'too_large', 'Publication exceeds 2 MiB.')
  }
  for (const [path, raw] of files) {
    requireInput(typeof raw === 'string' && raw.isWellFormed())
    if (path === manifestPath) {
      const { name, repositories } = readManifest(raw)
      requireInput(JSON.stringify({ schema_version: 1, name, repositories }) === raw)
    }
  }
  return { files }
}
