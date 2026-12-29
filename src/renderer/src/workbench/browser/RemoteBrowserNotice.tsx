import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useIntlLocale } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { subscribeAppStoreKeys, useAppStoreKey } from '@/store/use-app-store-keys'

type Props = { environmentId: string; workspaceId: string; pageId: string }

// Switching tabs unmounts the notice. Forget acknowledgements when the page closes.
const acknowledged = new Map<string, Props>()
let unsubscribe: (() => void) | undefined

function rememberPage(props: Props) {
  acknowledged.set(props.pageId, props)
  unsubscribe ??= subscribeAppStoreKeys(['browserPagesByWorkspace'], () => {
    const pages = useAppStore.getState().browserPagesByWorkspace
    for (const [id, { workspaceId }] of acknowledged) {
      if (!pages[workspaceId]?.some((page) => page.id === id)) {
        acknowledged.delete(id)
      }
    }
    if (!acknowledged.size) {
      unsubscribe?.()
      unsubscribe = undefined
    }
  })
}

export function RemoteBrowserNotice(props: Props) {
  const { environmentId, pageId } = props
  const zh = useIntlLocale().startsWith('zh')
  const [accepted, setAccepted] = useState(
    () => acknowledged.get(pageId)?.environmentId === environmentId
  )
  const saved = useAppStoreKey(
    'runtimeEnvironments',
    (hosts) => hosts.find((host) => host.id === environmentId)?.accessMode
  )
  const current = useRuntimeHostStatusSelector(environmentId, (entry) => entry?.status?.accessMode)
  const fullAccess = (current ?? saved) === 'full'
  if (accepted || !fullAccess) {
    return null
  }

  return (
    <Dialog open>
      <DialogContent size="confirm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{zh ? '你正在使用远程浏览器' : 'You’re using a remote browser'}</DialogTitle>
          <DialogDescription>
            {zh
              ? '浏览器运行在远程电脑上，保存的密码和登录状态可能留在那台电脑上。请勿保存密码，使用后请退出网站账号。'
              : 'This browser runs on a remote computer. Saved passwords and sign-in sessions may remain there. Don’t save passwords, and sign out of websites when you’re done.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            onClick={() => {
              rememberPage(props)
              setAccepted(true)
            }}
          >
            {zh ? '我知道了' : 'Got it'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
