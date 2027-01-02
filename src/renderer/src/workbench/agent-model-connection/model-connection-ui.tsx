import { Box } from 'lucide-react'
import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type {
  ModelConnectionAgent,
  ModelConnectionError,
  ModelConnectionResult,
  NativeUnavailableReason,
  ProviderProbeResult,
  ProviderProtocol,
  ProviderIcon as Icon,
  ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import {
  BUILT_IN_KEY_STATUS,
  formatBuiltInKeyStatus
} from '../../../../shared/workbench/built-in-key-status'
import { generatedProviderMark } from './provider-icon-mark'
import maasMark from './maas-mark.svg'
import './agent-model-connection.css'

export { BUILT_IN_KEY_STATUS, formatBuiltInKeyStatus }

function PngProviderIcon({ src }: { src: string }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  return failed ? (
    <Box className="amc-provider-icon" aria-hidden="true" />
  ) : (
    <img
      className="amc-provider-icon amc-provider-icon-image"
      src={src}
      alt=""
      onError={() => setFailed(true)}
    />
  )
}

export function ProviderIcon({
  builtIn,
  icon,
  glyph
}: {
  builtIn?: boolean
  icon?: Icon
  glyph?: ReturnType<typeof generatedProviderMark>
}): React.JSX.Element {
  if (builtIn) {
    return <img className="amc-provider-icon" src={maasMark} alt="" />
  }
  if (icon?.kind === 'image') {
    return <PngProviderIcon key={icon.src} src={icon.src} />
  }
  if (glyph) {
    const style: CSSProperties & { '--amc-icon-hue': number } = { '--amc-icon-hue': glyph.hue }
    return (
      <span
        className="amc-provider-icon amc-provider-icon-initials"
        style={style}
        aria-hidden="true"
      >
        {glyph.text}
      </span>
    )
  }
  return <Box className="amc-provider-icon" aria-hidden="true" />
}

export function SavedProviderIcon({ provider }: { provider: ProviderSummary }): React.JSX.Element {
  return (
    <ProviderIcon
      builtIn={!!provider.builtIn}
      icon={provider.icon}
      glyph={generatedProviderMark(provider.icon, provider)}
    />
  )
}

export const AGENT_NAME: Record<ModelConnectionAgent, string> = {
  claude: 'Claude Code',
  opencode: 'OpenCode 1.x',
  opencode2: 'OpenCode 2.x',
  dsh: 'DeepSeek Harness',
  copilot: 'Copilot CLI',
  grok: 'Grok Build'
}

export const PROTOCOL_NAME: Record<ProviderProtocol, string> = {
  'openai-chat': 'OpenAI Chat',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini'
}

export const NATIVE_UNAVAILABLE: Record<NativeUnavailableReason, string> = {
  'not-installed': '未找到本机 CLI。确认默认命令可在本机运行后重新检测',
  'unknown-version': '无法识别 CLI 版本。核对启动命令或更新客户端后重新检测',
  'launch-override': '当前启动命令、参数或环境改变了默认配置。核对本行的启动设置后重新读取',
  'shell-override':
    '终端 Shell 或启动配置存在覆盖，暂不能确认两边读取同一份配置。核对「设置 → 终端」选择的 Shell、启动脚本或命令覆盖后重新读取',
  'config-override':
    'Monica 与外部 CLI 未确认读取同一份配置。核对账户目录、环境或项目配置后重新读取',
  'session-environment':
    '无法确认 Monica 终端与外部 CLI 使用相同环境。核对所选 Shell 的初始化和环境设置后重新读取；若终端服务仍沿用旧环境，先保存工作，再重启该服务',
  'unsupported-platform': '当前执行位置不能与本机 CLI 共用配置',
  chat: '当前使用 Chat 启动，不能和外部 CLI 共用配置。可在本行切换到 CLI 后重新读取',
  unknown: '无法确认原生配置。检查文件访问权限后重新读取'
}

export const CONNECTION_ERROR: Record<ModelConnectionError, string> = {
  'invalid-input': '输入不完整或格式不正确。核对后重试',
  conflict: '接入相关的配置存在冲突，未覆盖现有内容。核对相关字段后重新读取',
  'missing-key': '缺少 API 密钥。若要在新地址测试，请输入 API 密钥',
  unknown: '无法确认操作结果。重新读取后再试',
  'in-use': '此提供商仍被智能体使用。先解除接入或更换提供商',
  incompatible: '当前端点或模型与此智能体不兼容。重新选择后再预览',
  unavailable: '当前无法使用原生配置。核对启动方式和配置位置后重新读取',
  'proxy-auth-failed': '代理认证失败，请检查代理账号和密码后重试',
  'stale-preview': '预览已失效。重新读取配置并核对新的预览',
  'credential-unverified': '无法确认外部 CLI 会读取所选密钥。核对原生凭据后重试',
  'dsh-selection-unknown':
    '无法确认本次改动会怎样影响 /model 保存的选择，未写入。核对 DeepSeek Harness 的原生选择后重新读取配置',
  'dsh-selection-dependent':
    '本次改动会使 /model 保存的选择失效，未写入。先在 DeepSeek Harness 改选不依赖本次接入的可用模型，然后重新读取配置',
  'not-found': '找不到原有设置。重新读取最新设置后重试'
}

export const PROBE_ERROR: Record<
  Exclude<ProviderProbeResult['kind'], 'model-list' | 'model-response'>,
  string
> = {
  cancelled: '已停止测试',
  'missing-key': CONNECTION_ERROR['missing-key'],
  'provider-changed': '提供商已在其他窗口更改。重新打开编辑后再测试',
  auth: '密钥未通过认证。核对 API 密钥后重试',
  'proxy-auth-failed': '代理认证失败，请检查代理账号和密码后重试',
  'no-list': '此端点未提供可用的模型列表。可手填模型 ID',
  'rate-limit': '端点暂时限制请求。稍后重试',
  unavailable: '无法访问端点。核对地址和网络后重试',
  'invalid-response': '端点返回的内容无法识别。核对协议和地址后重试'
}

export type OperationFailure = Extract<ModelConnectionResult<unknown>, { ok: false }>

export function SettingField({
  label,
  children,
  labelVariant = 'default'
}: {
  label: string
  children: (id: string) => ReactNode
  labelVariant?: 'default' | 'agent'
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="amc-field">
      {labelVariant === 'agent' ? (
        <label htmlFor={id} className="text-xs font-normal text-muted-foreground">
          {label}
        </label>
      ) : (
        <Label htmlFor={id}>{label}</Label>
      )}
      {children(id)}
    </div>
  )
}

export type ModelSettingOption = {
  value: string
  label: string
  protocol?: ProviderProtocol
  icon?: ReactNode
}

export function ModelSettingSelect({
  id,
  options,
  value,
  onChange,
  placeholder,
  disabled
}: {
  id: string
  options: ModelSettingOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
}): React.JSX.Element {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        // The form's hidden select can emit an empty value while new options are mounting.
        // None of these menus offers a clear action.
        if (next !== '') {
          onChange(next)
        }
      }}
    >
      <SelectTrigger id={id} size="sm" data-amc-select="">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" align="start" data-amc-select="" lang="zh">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} textValue={option.label}>
            <span className="amc-select-option flex min-w-0 items-center gap-2">
              {option.icon}
              <span className="min-w-0">{option.label}</span>
              {option.protocol && (
                <Badge variant="outline" className="px-1.5 py-0 text-[11px] text-muted-foreground">
                  {PROTOCOL_NAME[option.protocol]}
                </Badge>
              )}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function FailureDetails({
  failure,
  message = failure.reason ? NATIVE_UNAVAILABLE[failure.reason] : CONNECTION_ERROR[failure.code]
}: {
  failure: OperationFailure
  message?: string
}): React.JSX.Element {
  return (
    <div role="alert" className="amc-stack amc-error">
      <p>{message}</p>
      {failure.path || failure.fields?.length ? (
        <details className="amc-details">
          <summary>查看配置详情</summary>
          {failure.path && <p className="amc-literal">{failure.path}</p>}
          {failure.fields?.length ? (
            <p className="amc-literal">{failure.fields.join('、')}</p>
          ) : null}
        </details>
      ) : null}
    </div>
  )
}
