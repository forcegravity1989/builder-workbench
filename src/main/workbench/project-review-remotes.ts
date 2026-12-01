import { parseCodeHubRemote } from '../../shared/codehub'
import { normalizeGitRemoteUrl } from '../../shared/git/remotes/git-remote-identity'
import { parseGitRemoteVerboseLine } from '../../shared/git/remotes/git-remote-url-index'
import { resolveRemoteHeadBranchViaExec } from '../../shared/git/refs/git-default-base-ref'
import {
  resolveTrunkBaseline,
  trunkSyncTargetFromSymbolic,
  type TrunkGitExec
} from './trunk-baseline'

export type ProjectReviewRemotes = {
  target: string
  targetUrl: string
  publish: string
  pushUrl: string
}

export function projectReviewConfirmation(
  route: ProjectReviewRemotes | null,
  base: string | null | undefined
): string {
  return JSON.stringify(
    route
      ? [route.target, route.targetUrl, route.publish, normalizeGitRemoteUrl(route.pushUrl), base]
      : null
  )
}

export async function readProjectGitRemotes(git: TrunkGitExec) {
  const { stdout } = await git(['remote', '-v'])
  const targets = new Map<string, string>()
  const pushUrls = new Map<string, Map<string, string>>()
  for (const line of stdout.split(/\r?\n/)) {
    const entry = parseGitRemoteVerboseLine(line)
    if (!entry) {
      continue
    }
    const key = normalizeGitRemoteUrl(entry.url)
    if (entry.direction === 'fetch') {
      if (key && !targets.has(entry.name)) {
        targets.set(entry.name, key)
      }
    } else {
      const urls = pushUrls.get(entry.name) ?? new Map<string, string>()
      urls.set(key?.toLowerCase() ?? '', entry.url)
      pushUrls.set(entry.name, urls)
    }
  }

  return { targets, pushUrls }
}

export async function resolveProjectReviewRemotes(
  git: TrunkGitExec,
  selection?: { target: string; publish: string }
): Promise<ProjectReviewRemotes | null> {
  const { targets, pushUrls } = await readProjectGitRemotes(git)
  const makeRoute = (target: string, publish: string): ProjectReviewRemotes | null => {
    const project = targets.get(target)
    const urls = pushUrls.get(publish)
    const source = urls?.size === 1 ? [...urls][0] : undefined
    if (
      !project ||
      !source?.[0] ||
      targets.get(publish)?.toLowerCase() !== source[0] ||
      project.toLowerCase() === source[0]
    ) {
      return null
    }
    return { target, targetUrl: project, publish, pushUrl: source[1] }
  }

  if (selection) {
    return makeRoute(selection.target, selection.publish)
  }

  const configured = await git(['config', '--local', '--get', 'monica.reviewRemotes']).then(
    ({ stdout }) => stdout.trim(),
    (error: unknown) => {
      if (typeof error === 'object' && error && 'code' in error && error.code === 1) {
        return ''
      }
      throw error
    }
  )
  if (configured) {
    const [target, publish, extra] = configured.split(/\s+/)
    const route = target && publish && !extra ? makeRoute(target, publish) : null
    if (!route) {
      throw new Error('项目的主仓或推送仓已失效，请在项目设置重新选择。')
    }
    return route
  }

  if (targets.has('upstream') && pushUrls.has('origin')) {
    if ((pushUrls.get('origin')?.size ?? 0) !== 1 || pushUrls.get('origin')?.has('')) {
      throw new Error('无法确认 origin 的推送仓，请在项目设置选择唯一的推送仓。')
    }
    const route = makeRoute('upstream', 'origin')
    if (!route && targets.get('origin')?.toLowerCase() !== targets.get('upstream')?.toLowerCase()) {
      throw new Error(
        'origin 的推送地址无法用于同步 fork，请在项目设置选择拉取和推送地址都指向 fork 的远端。'
      )
    }
    return route
  }

  const codeHubRemotes = [...targets].flatMap(([name, key]) => {
    const project = parseCodeHubRemote(`https://${key}`)
    return project ? [{ name, project }] : []
  })
  if (codeHubRemotes.length !== 2) {
    return null
  }
  const [first, second] = codeHubRemotes
  if (!first || !second || first.project.host !== second.project.host) {
    return null
  }
  const personal = ({ project }: typeof first) =>
    project.project
      .split('/')
      .slice(0, -1)
      .some((part) => /^\d{8}$/.test(part))
  if (personal(first) === personal(second)) {
    return null
  }
  const route = personal(first)
    ? makeRoute(second.name, first.name)
    : makeRoute(first.name, second.name)
  if (!route) {
    throw new Error('无法确认 CodeHub 的推送仓，请在项目设置核对。')
  }
  return route
}

export async function resolveProjectReviewTarget(
  git: TrunkGitExec,
  pinnedRef: string | null,
  remotes: ProjectReviewRemotes
) {
  const remotePrefix = `refs/remotes/${remotes.target}/`
  const shortPrefix = `${remotes.target}/`
  let symbolic: string
  if (pinnedRef?.startsWith(remotePrefix) || pinnedRef?.startsWith(shortPrefix)) {
    symbolic = pinnedRef.startsWith(remotePrefix)
      ? pinnedRef
      : remotePrefix + pinnedRef.slice(shortPrefix.length)
  } else {
    let branch = await resolveRemoteHeadBranchViaExec(git, remotes.target)
    if (!branch) {
      const { stdout } = await git(['ls-remote', '--symref', '--', remotes.target, 'HEAD'])
      branch = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(stdout.replaceAll('\r', ''))?.[1] ?? null
    }
    if (!branch) {
      throw new Error('无法确认主仓分支，请获取主仓代码后重试。')
    }
    symbolic = remotePrefix + branch
  }
  const { stdout } = await git(['config', '--null', '--get-regexp', '^remote\\..*\\.fetch$'])
  const sync = trunkSyncTargetFromSymbolic(symbolic, stdout)
  if (sync?.remoteName !== remotes.target) {
    throw new Error('无法确认主仓分支的本地跟踪位置，请检查项目远端设置。')
  }
  return { symbolic, sync }
}

export async function resolveProjectReviewBase(
  git: TrunkGitExec,
  pinnedRef: string | null,
  remotes: ProjectReviewRemotes | null
) {
  if (!remotes) {
    return resolveTrunkBaseline(git, pinnedRef)
  }
  const { symbolic } = await resolveProjectReviewTarget(git, pinnedRef, remotes)
  return resolveTrunkBaseline(git, symbolic)
}
