import { useLayoutEffect, useRef, type ReactElement } from 'react'
import { create } from 'zustand'
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { isWorkbenchShell } from '../is-workbench-shell'

type Step = 'settings' | 'qr'
const useGuide = create<{ target: { botId: string; step: Step } | null }>(() => ({ target: null }))
const seen = 'workbench.bot-welink-guide.seen'

export function guideFirstBot(botId: string, needsCredentials: boolean) {
  if (!isWorkbenchShell() || localStorage.getItem(seen)) {
    return
  }
  localStorage.setItem(seen, '1')
  if (!needsCredentials) {
    return
  }
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  setRightSidebarTab('bot-activity')
  setRightSidebarOpen(true)
  useGuide.setState({ target: { botId, step: 'settings' } })
}

export function BotWelinkGuide({
  botId,
  step,
  advance,
  children
}: {
  botId?: string
  step: Step
  advance: () => void
  children: ReactElement
}) {
  const active = useGuide(({ target }) => target?.botId === botId && target?.step === step)
  const anchor = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!active) {
      return
    }
    const { setContextualToursBlockingSurfaceVisible } = useAppStore.getState()
    setContextualToursBlockingSurfaceVisible(true)
    anchor.current?.scrollIntoView({ block: 'center' })
    return () => setContextualToursBlockingSurfaceVisible(false)
  }, [active])
  if (!active || !botId) {
    return children
  }
  const settings = step === 'settings'
  const dismiss = () => useGuide.setState({ target: null })
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) {
          dismiss()
        }
      }}
    >
      <PopoverAnchor asChild ref={anchor}>
        {children}
      </PopoverAnchor>
      <PopoverContent
        side="left"
        sideOffset={8}
        className="w-64 overflow-visible"
        onFocusOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <PopoverArrow />
        <div className="flex flex-col gap-2 p-4">
          <strong className="text-sm">{settings ? '为 Bot 配置 WeLink' : '扫码获取 AK/SK'}</strong>
          <p className="text-sm text-muted-foreground">
            {settings
              ? '打开这个 Bot 的设置，连接 WeLink 助手。'
              : '下一步将展开二维码，请用 WeLink 扫码授权。'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={dismiss}>
              跳过
            </Button>
            <Button
              size="sm"
              onClick={() => {
                useGuide.setState({ target: settings ? { botId, step: 'qr' } : null })
                advance()
              }}
            >
              下一步
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
