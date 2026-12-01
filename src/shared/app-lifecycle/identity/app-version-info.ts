import { isValidAppVersion } from './app-version'

export type AppVersionInfo = {
  product: 'monica' | 'orca'
  productVersion: string | null
  upstreamVersion: string | null
  runtime: 'packaged' | 'development' | 'web'
}

type AppVersionInputs = {
  isWorkbench: boolean
  isPackaged: boolean
  appVersion: string
  upstreamVersion?: string | null
  developmentProductVersion?: string | null
  runtime?: 'web'
}

function validVersion(value: string | null | undefined): string | null {
  const version = value?.trim()
  return version && isValidAppVersion(version) ? version : null
}

export function resolveAppVersionInfo(input: AppVersionInputs): AppVersionInfo {
  const product = input.isWorkbench ? 'monica' : 'orca'
  if (input.runtime === 'web') {
    return { product, productVersion: null, upstreamVersion: null, runtime: 'web' }
  }
  const appVersion = validVersion(input.appVersion)
  return {
    product,
    productVersion:
      input.isWorkbench && !input.isPackaged
        ? validVersion(input.developmentProductVersion)
        : appVersion,
    upstreamVersion: input.isWorkbench ? validVersion(input.upstreamVersion) : appVersion,
    runtime: input.isPackaged ? 'packaged' : 'development'
  }
}
