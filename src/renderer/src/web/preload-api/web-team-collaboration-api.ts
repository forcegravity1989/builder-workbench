import type { PreloadApi } from '../../../../preload/api-types'

export function createWebTeamCollaborationApi(): Partial<PreloadApi> {
  return {
    teamCollaboration: {
      projectMaterial: async () => {
        throw new Error('请在 Monica 桌面端管理项目资料。')
      },
      projectIssues: async () => {
        throw new Error('请在 Monica 桌面端读取项目任务。')
      },
      project: async () => {
        throw new Error('请在已登录 W3 的 Monica 桌面端打开项目。')
      },
      sendReview: async () => {
        throw new Error('向已保存主机直接发送评审需要 Monica 桌面端。')
      },
      resolveMemberName: async () => undefined,
      readDirectory: async () => {
        throw new Error('团队目录读取需要 Monica 桌面端和本机 welink-cli。')
      },
      syncHosts: async () => {
        throw new Error('团队主机同步需要 Monica 桌面端和本机 welink-cli。')
      },
      writeDirectory: async () => {
        throw new Error('团队目录同步需要 Monica 桌面端和本机 welink-cli。')
      },
      listGroupSpaces: async () => {
        throw new Error('群列表读取需要 Monica 桌面端和已登录的 W3 账户。')
      },
      resolveGroupSpace: async () => {
        throw new Error('群 ID 解析需要 Monica 桌面端和已登录的 W3 账户。')
      }
    }
  }
}
