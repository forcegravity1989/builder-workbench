// The WeLink project bot's contracts shared by main, preload and renderer: the gateway's
// socket-derived status, the project binding written into the bot's memory, and how a chosen
// local project turns into that binding.
import { foldComparableGitHubHost } from '../git/remotes/git-remote-host-alias'
import { splitGitRemoteKey } from '../git/remotes/git-remote-identity'
import { getPublicForgeProviderForHost } from '../git/remotes/public-forge-host'

export type WelinkGatewayStatus =
  | { state: 'unconfigured' }
  | { state: 'connecting' }
  | { state: 'open' }
  | { state: 'closed'; reason?: string }

/** What the settings page may see of the sealed pair: the AK, which identifies the assistant, and
 *  whether an SK is sealed. The SK never leaves main — its field shows a mask and takes a whole
 *  new one, so an edit replaces the secret instead of exposing part of it. */
export type WelinkCredentialsView = { ak: string; hasSk: boolean }

/** What the bot's `memory/project-binding.md` carries, and what its skills read from it. */
export type WelinkProjectBinding = {
  name: string
  path?: string
  /** `owner/repo` when the project's remote is GitHub. */
  githubRepo?: string
  /** Full `namespace/project` path when the remote is a self-hosted CodeHub. */
  codehubRepo?: string
  /** That CodeHub's API host; its tokens do not cross instances. */
  codehubDomain?: string
  /** The WeLink cloud space the group's artefacts go to; asked for once, then remembered. */
  oneboxSpaceId?: string
  boundAt: string
}

/** A project on this computer, as the picker lists it. */
export type WelinkProjectPick = {
  repoId: string
  name: string
  path: string
}

export type WelinkProjectBindingDraft = Omit<WelinkProjectBinding, 'boundAt'>

/** What the renderer sends to bind a bot to one of this computer's projects. */
export type WelinkBindProjectArgs = { botId: string } & WelinkProjectBindingDraft

/** A remote URL's own path, spelled as the remote spells it; null unless its host is `host`.
 *  The canonical key is case-folded for comparison, but a repo path is addressed as written. */
function remotePathAsSpelled(remoteUrl: string | null | undefined, host: string): string | null {
  if (!remoteUrl) {
    return null
  }
  const url =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(remoteUrl) ??
    /^[^@/\s]+@([^:/\s]+):(.+)$/.exec(remoteUrl)
  if (!url) {
    return null
  }
  const [, urlHost, urlPath] = url
  if (urlHost.toLowerCase() !== host.toLowerCase()) {
    return null
  }
  const path = urlPath.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '')
  return path ? path : null
}

/** The binding a chosen local project yields: its name and path, plus the repo identity its remote
 *  proves, so the issue and research skills need no round of questions in the group. */
export function welinkBindingFromProject(project: {
  displayName: string
  path: string
  /** The registration's canonical remote key, `host/path`; absent proves no repo identity. */
  canonicalKey?: string | null
  /** The same remote's URL, which keeps the repo path's own spelling. */
  remoteUrl?: string | null
}): WelinkProjectBindingDraft {
  const binding: WelinkProjectBindingDraft = {
    name: project.displayName,
    path: project.path
  }
  const parts = splitGitRemoteKey(project.canonicalKey, foldComparableGitHubHost)
  if (!parts) {
    return binding
  }
  const provider = getPublicForgeProviderForHost(parts.host)
  if (provider !== 'github' && provider !== null) {
    // Another public forge (GitLab, Bitbucket, …) has no skill here yet: leave the repo identity
    // out rather than naming a repo the skills would call with the wrong CLI.
    return binding
  }
  const repo = remotePathAsSpelled(project.remoteUrl, parts.host) ?? parts.tail
  if (provider === 'github') {
    binding.githubRepo = repo
  } else {
    // A self-hosted remote is this team's CodeHub: host and full path are what codehub-cli takes.
    binding.codehubDomain = parts.host
    binding.codehubRepo = repo
  }
  return binding
}
