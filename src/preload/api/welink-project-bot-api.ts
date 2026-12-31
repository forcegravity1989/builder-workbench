import type {
  WelinkQrResult,
  WelinkBindProjectArgs,
  WelinkCredentialsView,
  WelinkGatewayStatus,
  WelinkProjectBinding
} from '../../shared/workbench/welink-project-bot'

export type WelinkProjectBotApi = {
  qr: (action: 'start' | 'poll' | 'stop', id: string) => Promise<WelinkQrResult>
  /** An empty `sk` keeps the sealed one; only a whole new SK replaces it. */
  setCredentials: (args: { botId: string; ak: string; sk?: string }) => Promise<WelinkGatewayStatus>
  credentials: (args: { botId: string }) => Promise<WelinkCredentialsView | null>
  bindProject: (args: WelinkBindProjectArgs) => Promise<WelinkProjectBinding>
  readBinding: (args: { botId: string }) => Promise<WelinkProjectBinding | null>
  status: (args: { botId: string }) => Promise<WelinkGatewayStatus>
  allStatuses: () => Promise<Record<string, WelinkGatewayStatus>>
  /** Whether this bot's WeLink conversations run their senders in parallel; absent config is serial. */
  groupParallel: (args: { botId: string }) => Promise<boolean | 'smart'>
  setGroupParallel: (args: {
    botId: string
    parallel: boolean | 'smart'
  }) => Promise<boolean | 'smart'>
}
