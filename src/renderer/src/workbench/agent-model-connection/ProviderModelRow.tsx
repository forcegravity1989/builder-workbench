import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  ProviderProbeSchema,
  type ProviderEndpoint,
  type ProviderModel,
  type ProviderProtocol
} from '../../../../shared/workbench/agent-model-connection'
import { PROTOCOL_NAME } from './model-connection-ui'

export type ModelProtocolFeedback = { success: boolean; message: string }

export function ProviderModelRow({
  model,
  endpoints,
  feedback,
  busy,
  testing,
  testActive,
  modelLocked,
  onToggle,
  onTest,
  onRemove
}: {
  model: ProviderModel
  endpoints: ProviderEndpoint[]
  feedback: Record<string, ModelProtocolFeedback>
  busy: boolean
  testing: boolean
  testActive: boolean
  modelLocked: boolean
  onToggle(protocol: ProviderProtocol): void
  onTest(): void
  onRemove(): void
}): React.JSX.Element {
  return (
    <div className="amc-stack amc-model-row" data-model={model.id}>
      <div className="amc-model-heading">
        <strong className="amc-model-id amc-literal">{model.id}</strong>
        <div className="amc-actions">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              !testActive &&
              (busy ||
                testing ||
                !endpoints.some(
                  (endpoint) =>
                    ProviderProbeSchema.shape.baseUrl.safeParse(endpoint.baseUrl).success
                ))
            }
            aria-label={`${testActive ? '停止测试' : '测试模型'} ${model.id}`}
            onClick={onTest}
          >
            {testActive ? '停止测试' : '测试模型'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || modelLocked}
            aria-label={`移除模型 ${model.id}`}
            onClick={onRemove}
          >
            移除模型
          </Button>
        </div>
      </div>
      <div className="amc-actions" role="group" aria-label={`${model.id} 的协议`}>
        {endpoints.map((endpoint) => {
          const source = model.protocols.find((item) => item.protocol === endpoint.protocol)
          const configured = ProviderProbeSchema.shape.baseUrl.safeParse(endpoint.baseUrl).success
          const result = configured ? feedback[`${model.id}:${endpoint.protocol}`] : undefined
          const status = !configured
            ? endpoint.baseUrl.trim()
              ? 'Base URL 无效'
              : 'Base URL 未配置'
            : (result?.message ?? '尚未测试')
          const enabled = source?.enabled ?? false
          const provenance = source
            ? { list: '获取模型列表', test: '模型测试', manual: '手动启用' }[source.source]
            : '尚未记录'
          return (
            <Tooltip key={endpoint.id}>
              <TooltipTrigger asChild>
                <span
                  className="amc-badge-wrap"
                  tabIndex={!configured ? 0 : undefined}
                  role={!configured ? 'group' : undefined}
                  aria-label={`${PROTOCOL_NAME[endpoint.protocol]}，${status}`}
                >
                  <button
                    type="button"
                    className="amc-protocol-badge"
                    data-model-protocol={endpoint.protocol}
                    data-enabled={enabled}
                    aria-pressed={enabled}
                    aria-label={`${PROTOCOL_NAME[endpoint.protocol]}，${enabled ? '已启用' : '未启用'}，${status}`}
                    disabled={busy || modelLocked || !configured}
                    onClick={() => onToggle(endpoint.protocol)}
                  >
                    <span
                      aria-hidden="true"
                      className="amc-protocol-dot"
                      data-status={result ? (result.success ? 'success' : 'failure') : 'unknown'}
                    />
                    {PROTOCOL_NAME[endpoint.protocol]}
                  </button>
                </span>
              </TooltipTrigger>
              <TooltipContent
                lang="zh"
                side="top"
                sideOffset={6}
                collisionPadding={12}
                wrap="normal"
                className="amc-protocol-tooltip"
              >
                <div>{PROTOCOL_NAME[endpoint.protocol]}</div>
                <div>{status}</div>
                <div>{enabled ? '已启用' : '未启用'}</div>
                <div>来源：{provenance}</div>
                {endpoint.baseUrl.trim() && <div>地址：{endpoint.baseUrl}</div>}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </div>
  )
}
