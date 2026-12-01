import { readFileSync } from 'node:fs'

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const STABLE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/

function requireVersion(value, source, stable = false) {
  if (
    typeof value !== 'string' ||
    !(stable ? STABLE_VERSION_PATTERN : VERSION_PATTERN).test(value)
  ) {
    throw new Error(
      `${source} must contain ${stable ? 'a stable Monica version' : 'a valid version'}.`
    )
  }
  return value
}

export function resolveBuildVersions({ packageVersion, baselineVersion, environment }) {
  const orcaUpstreamVersion = requireVersion(packageVersion, 'package.json.version')
  if (environment.WORKBENCH_SHELL !== '1') {
    return { orcaUpstreamVersion, workbenchProductVersion: null }
  }

  const releaseVersion = environment.WORKBENCH_RELEASE_VERSION?.trim()
  const adhocVersion =
    environment.ORCA_WIN_ADHOC === '1' || environment.ORCA_MAC_ADHOC === '1'
      ? environment.ORCA_ADHOC_BUILD_VERSION?.trim()
      : undefined
  const workbenchProductVersion = releaseVersion
    ? requireVersion(releaseVersion, 'WORKBENCH_RELEASE_VERSION')
    : adhocVersion
      ? requireVersion(adhocVersion, 'ORCA_ADHOC_BUILD_VERSION')
      : requireVersion(
          typeof baselineVersion === 'function' ? baselineVersion() : baselineVersion,
          'config/workbench-release-baseline.json',
          true
        )

  return { orcaUpstreamVersion, workbenchProductVersion }
}

export function readBuildVersions(environment = process.env) {
  const { version: packageVersion } = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
  )
  const baselineVersion = () => {
    const { version } = JSON.parse(
      readFileSync(new URL('../../workbench-release-baseline.json', import.meta.url), 'utf8')
    )
    return version
  }
  return resolveBuildVersions({ packageVersion, baselineVersion, environment })
}
