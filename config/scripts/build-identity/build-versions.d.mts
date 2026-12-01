export type BuildVersions = {
  orcaUpstreamVersion: string
  workbenchProductVersion: string | null
}

export function resolveBuildVersions(inputs: {
  packageVersion: unknown
  baselineVersion: unknown
  environment: Record<string, string | undefined>
}): BuildVersions

export function readBuildVersions(environment?: Record<string, string | undefined>): BuildVersions
