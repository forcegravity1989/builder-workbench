import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import {
  readBuildVersions,
  resolveBuildVersions
} from '../../../../config/scripts/build-identity/build-versions.mjs'

const inputs = { packageVersion: '1.4.287', baselineVersion: '1.2.1' }

test('keeps Orca provenance and resolves Monica release, channel and local baseline sources', () => {
  const sourcePackage = JSON.parse(
    readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')
  )
  const localBaseline = JSON.parse(
    readFileSync(
      new URL('../../../../config/workbench-release-baseline.json', import.meta.url),
      'utf8'
    )
  )
  assert.equal(sourcePackage.version, '1.4.300')
  assert.equal(localBaseline.version, '1.2.1')
  assert.deepEqual(readBuildVersions({ WORKBENCH_SHELL: '1' }), {
    orcaUpstreamVersion: sourcePackage.version,
    workbenchProductVersion: localBaseline.version
  })

  const unreadableBaseline = () => {
    throw new Error('The unrelated baseline must not be read.')
  }
  assert.deepEqual(
    resolveBuildVersions({
      ...inputs,
      baselineVersion: unreadableBaseline,
      environment: {
        WORKBENCH_SHELL: '1',
        WORKBENCH_RELEASE_VERSION: ' 1.2.2 ',
        ORCA_WIN_ADHOC: '1',
        ORCA_ADHOC_BUILD_VERSION: '1.2.3-local.123.dc81ab68ca',
        npm_package_version: '9.9.9'
      }
    }),
    { orcaUpstreamVersion: '1.4.287', workbenchProductVersion: '1.2.2' }
  )
  for (const flag of ['ORCA_WIN_ADHOC', 'ORCA_MAC_ADHOC']) {
    assert.equal(
      resolveBuildVersions({
        ...inputs,
        baselineVersion: unreadableBaseline,
        environment: {
          WORKBENCH_SHELL: '1',
          [flag]: '1',
          ORCA_ADHOC_BUILD_VERSION: ' 1.2.1-local.123.dc81ab68ca '
        }
      }).workbenchProductVersion,
      '1.2.1-local.123.dc81ab68ca'
    )
  }
  assert.equal(
    resolveBuildVersions({
      ...inputs,
      environment: { WORKBENCH_SHELL: '1', ORCA_ADHOC_BUILD_VERSION: '9.9.9' }
    }).workbenchProductVersion,
    '1.2.1'
  )
  assert.deepEqual(
    resolveBuildVersions({
      ...inputs,
      baselineVersion: unreadableBaseline,
      environment: { WORKBENCH_RELEASE_VERSION: '1.2.2' }
    }),
    { orcaUpstreamVersion: '1.4.287', workbenchProductVersion: null }
  )
})

test('reads the baseline only on fallback and rejects malformed selected version sources', () => {
  let baselineReads = 0
  assert.equal(
    resolveBuildVersions({
      ...inputs,
      baselineVersion: () => {
        baselineReads += 1
        return '1.2.1'
      },
      environment: { WORKBENCH_SHELL: '1', WORKBENCH_RELEASE_VERSION: '   ' }
    }).workbenchProductVersion,
    '1.2.1'
  )
  assert.equal(baselineReads, 1)
  assert.throws(
    () => resolveBuildVersions({ ...inputs, packageVersion: null, environment: {} }),
    /package\.json\.version/
  )
  assert.throws(
    () =>
      resolveBuildVersions({
        ...inputs,
        baselineVersion: () => '1.2.1-local.123',
        environment: { WORKBENCH_SHELL: '1' }
      }),
    /stable Monica version/
  )
  assert.throws(
    () =>
      resolveBuildVersions({
        ...inputs,
        environment: { WORKBENCH_SHELL: '1', WORKBENCH_RELEASE_VERSION: 'latest' }
      }),
    /WORKBENCH_RELEASE_VERSION/
  )
  assert.throws(
    () =>
      resolveBuildVersions({
        ...inputs,
        environment: {
          WORKBENCH_SHELL: '1',
          ORCA_WIN_ADHOC: '1',
          ORCA_ADHOC_BUILD_VERSION: 'latest'
        }
      }),
    /ORCA_ADHOC_BUILD_VERSION/
  )
})
