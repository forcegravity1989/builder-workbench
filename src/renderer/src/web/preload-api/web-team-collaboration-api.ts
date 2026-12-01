import type { PreloadApi } from '../../../../preload/api-types'
import { uncodedTeamCollaborationFailure } from '../../../../shared/team-collaboration-failure'

// Web has no desktop process or welink-cli; return the same uncoded failure shape the IPC
// handlers use so callers handle one contract and the message stays visible to the user.
export function createWebTeamCollaborationApi(): Partial<PreloadApi> {
  return {
    teamCollaboration: {
      readDirectory: async () =>
        uncodedTeamCollaborationFailure('团队目录读取需要 Monica 桌面端和本机 welink-cli。'),
      syncHosts: async () =>
        uncodedTeamCollaborationFailure('团队主机同步需要 Monica 桌面端和本机 welink-cli。'),
      writeDirectory: async () =>
        uncodedTeamCollaborationFailure('团队目录同步需要 Monica 桌面端和本机 welink-cli。'),
      listGroupSpaces: async () => {
        throw new Error('群列表读取需要 Monica 桌面端和已登录的 W3 账户。')
      },
      resolveGroupSpace: async () => {
        throw new Error('群 ID 解析需要 Monica 桌面端和已登录的 W3 账户。')
      }
    }
  }
}
