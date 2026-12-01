import { app } from 'electron'
import {
  resolveAppVersionInfo,
  type AppVersionInfo
} from '../../../shared/app-lifecycle/identity/app-version-info'
import { isWorkbenchProduct } from '../../startup/workbench-product'

declare const ORCA_UPSTREAM_VERSION: string | undefined
declare const WORKBENCH_PRODUCT_VERSION: string | null | undefined

export function getAppVersionInfo(): AppVersionInfo {
  return resolveAppVersionInfo({
    isWorkbench: isWorkbenchProduct(),
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
    // 构建时固定源码上游版本，正式包的 package metadata 已被产品版本覆盖。
    // oxlint-disable-next-line unicorn/no-typeof-undefined
    upstreamVersion: typeof ORCA_UPSTREAM_VERSION !== 'undefined' ? ORCA_UPSTREAM_VERSION : null,
    developmentProductVersion:
      // oxlint-disable-next-line unicorn/no-typeof-undefined
      typeof WORKBENCH_PRODUCT_VERSION !== 'undefined' ? WORKBENCH_PRODUCT_VERSION : null
  })
}
