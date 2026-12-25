import type { Repo } from '../../../shared/repository/repo-types'
import { versionRepoIdentity } from '../../../shared/workbench/version-repo-identity'

// 仅在展示项目和读取版本目录时折叠这对域名，保持 Git 地址和跨主机写入校验不变。
export function wallRemoteKey(key: string): string {
  return key.replace(/^(git:)?codehub-dg-g\.huawei\.com\//, '$1codehub-g.huawei.com/')
}

export function projectVersionKey(repo: Repo): string | null {
  const key = versionRepoIdentity(repo)
  return key && wallRemoteKey(key)
}
