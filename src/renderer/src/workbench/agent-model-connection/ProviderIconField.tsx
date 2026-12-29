import { Box, ChevronDown, Globe, ImagePlus, Type } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  ProviderIcon as Icon,
  ProviderProtocol
} from '../../../../shared/workbench/agent-model-connection'
import type { ProviderIconImage } from '../../../../shared/workbench/provider-icon'
import { ProviderIcon } from './model-connection-ui'
import {
  downloadProviderIcon,
  providerIconHttpsAddress,
  uploadProviderIcon
} from './provider-icon-images'
import {
  DEFAULT_PROVIDER_ICON,
  generatedProviderMark,
  type ProviderIconFields
} from './provider-icon-mark'

const SITE_ICON_DISABLED_REASON = '先为当前协议填写 HTTPS Base URL'
type LoadOptions = { stillCurrent?(): boolean; showProgress?: boolean }

export function ProviderIconField({
  value,
  onChange,
  name,
  endpoints,
  activeProtocol,
  disabled
}: ProviderIconFields & {
  value: Icon | undefined
  onChange(icon: Icon): void
  activeProtocol: ProviderProtocol
  disabled: boolean
}): React.JSX.Element {
  const id = useId()
  const activeToast = useRef<string | number>(undefined)
  const fileInput = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const latestEndpoints = useRef(endpoints)
  useEffect(() => {
    latestEndpoints.current = endpoints
  }, [endpoints])
  useEffect(() => clearFeedback, [])

  const glyph = generatedProviderMark(value, { name, endpoints })
  const baseUrl = endpoints.find(({ protocol }) => protocol === activeProtocol)?.baseUrl ?? ''
  const address = providerIconHttpsAddress(baseUrl)
  const site = address && !address.search && !address.hash ? address : null
  const previewLabel = value?.kind === 'image' ? '图片' : glyph?.text || '默认方盒'

  function clearFeedback() {
    generation.current++
    if (activeToast.current !== undefined) {
      toast.dismiss(activeToast.current)
      activeToast.current = undefined
    }
  }

  function select(next: Icon) {
    clearFeedback()
    onChange(next)
  }

  function generate() {
    const next: Icon = { kind: 'generated', protocol: activeProtocol }
    select(next)
    if (!generatedProviderMark(next, { name, endpoints })) {
      activeToast.current = toast.info('名称和主域名没有可用文字，暂用默认图标')
    }
  }

  async function load(
    source: (current: () => boolean) => Promise<ProviderIconImage | null>,
    recovery: string,
    { stillCurrent = () => true, showProgress = true }: LoadOptions = {}
  ) {
    clearFeedback()
    const request = generation.current
    const current = () => request === generation.current && stillCurrent()
    if (showProgress) {
      activeToast.current = toast.loading('正在获取图标')
    }
    const icon = await source(current).catch(() => null)
    if (request !== generation.current) {
      return
    }
    if (!current()) {
      clearFeedback()
    } else if (icon) {
      onChange(icon)
      clearFeedback()
    } else {
      activeToast.current = toast.error(recovery, { id: activeToast.current })
    }
  }

  function fetchSite() {
    if (!site) {
      return
    }
    void load(
      (current) => downloadProviderIcon({ kind: 'favicon', url: site.origin }, current),
      '未获取到网站图标，已保留当前图标，可重试或上传图片',
      {
        stillCurrent: () =>
          latestEndpoints.current.find(({ protocol }) => protocol === activeProtocol)?.baseUrl ===
          baseUrl
      }
    )
  }

  return (
    <div className="amc-field">
      <div className="amc-icon-field-row">
        <div className="amc-icon-field-title">
          <Label htmlFor={id}>图标</Label>
          <div className="amc-icon-preview" role="img" aria-label={`图标预览：${previewLabel}`}>
            <ProviderIcon icon={value} glyph={glyph} />
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id={id}
              type="button"
              size="sm"
              variant="outline"
              aria-label="设置图标"
              disabled={disabled}
            >
              设置图标 <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent density="compact" align="end">
            <DropdownMenuItem onSelect={() => select(DEFAULT_PROVIDER_ICON)}>
              <Box /> 默认图标
            </DropdownMenuItem>
            {site ? (
              <DropdownMenuItem onSelect={fetchSite}>
                <Globe /> 自动获取网站图标
              </DropdownMenuItem>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuItem
                    aria-disabled="true"
                    aria-description={SITE_ICON_DISABLED_REASON}
                    onSelect={(event) => event.preventDefault()}
                  >
                    <Globe /> 自动获取网站图标
                  </DropdownMenuItem>
                </TooltipTrigger>
                <TooltipContent side="left" sideOffset={8}>
                  {SITE_ICON_DISABLED_REASON}
                </TooltipContent>
              </Tooltip>
            )}
            <DropdownMenuItem
              onSelect={() => {
                clearFeedback()
                fileInput.current?.click()
              }}
            >
              <ImagePlus /> 上传图片
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={generate}>
              <Type /> 自动生成图标
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".png,.jpg,.jpeg,.webp,.ico,.svg"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) {
              void load(
                () => uploadProviderIcon(file),
                '无法使用此图片，已保留当前图标，可换一张图片再试',
                { showProgress: false }
              )
            }
          }}
        />
      </div>
    </div>
  )
}
