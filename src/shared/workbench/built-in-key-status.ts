import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BuiltInProviderKeyStateSchema = lazyZodSchema(() =>
  z.enum(['pending', 'signed-out', 'expired', 'unassigned', 'failed', 'proxy-auth-failed', 'ready'])
)
export type BuiltInProviderKeyState = z.infer<typeof BuiltInProviderKeyStateSchema>

export const SafeBuiltInNetworkErrorCodeSchema = lazyZodSchema(() =>
  z.string().regex(/^(?:net::ERR_[A-Z0-9_]{1,64}|E[A-Z0-9_]{1,32})$/u)
)

export const BuiltInKeyFailureSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('timeout') }),
    z.object({ kind: z.literal('rate-limit') }),
    z.object({ kind: z.literal('forbidden') }),
    z.object({ kind: z.literal('http'), status: z.number().int().min(100).max(599) }),
    z.object({
      kind: z.literal('network'),
      code: SafeBuiltInNetworkErrorCodeSchema.optional()
    }),
    z.object({ kind: z.literal('invalid-response') }),
    z.object({ kind: z.literal('account-unconfirmed') })
  ])
)
export type BuiltInKeyFailure = z.infer<typeof BuiltInKeyFailureSchema>

export const BUILT_IN_KEY_STATUS: Record<BuiltInProviderKeyState, string> = {
  pending: '正在读取 API 密钥…',
  'signed-out': '待 W3 授权',
  expired: '建木登录已过期，请重新登录',
  unassigned: '当前账号未分配密钥',
  failed: '无法获取密钥',
  'proxy-auth-failed': '代理认证失败，请检查代理账号和密码后重试',
  ready: 'API 密钥不可用'
}

export function formatBuiltInKeyStatus(
  status: BuiltInProviderKeyState,
  failure?: BuiltInKeyFailure | null
): string {
  if (status !== 'failed' || !failure) {
    return BUILT_IN_KEY_STATUS[status]
  }
  switch (failure.kind) {
    case 'timeout':
      return '无法获取密钥：请求超时'
    case 'rate-limit':
      return '无法获取密钥：请求受限流（HTTP 429）'
    case 'forbidden':
      return '无法获取密钥：访问被拒绝（HTTP 403）'
    case 'http':
      return failure.status >= 500
        ? `无法获取密钥：网关服务异常（HTTP ${failure.status}）`
        : `无法获取密钥：请求失败（HTTP ${failure.status}）`
    case 'network':
      return failure.code
        ? `无法获取密钥：网络连接失败（${failure.code}）`
        : '无法获取密钥：网络连接失败'
    case 'invalid-response':
      return '无法获取密钥：网关返回数据格式异常'
    case 'account-unconfirmed':
      return '无法获取密钥：建木登录状态暂未确认'
  }
}
