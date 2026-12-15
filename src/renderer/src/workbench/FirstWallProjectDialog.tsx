import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  createCloneEntryRequest,
  launchAddProjectMenuAction
} from '@/components/sidebar/project-admission/menu/launch-add-project-menu-action'
import type { AddRepoDialogEntryRequest } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store'
import { notifyWorkbenchError } from './error-feedback'
import { isWallRowVisible } from './workbench-wall-projects'
import { clearFirstWallProjectRequest } from './project-page-state'

let firstProjectPromptOpened = false

export function useFirstWallProject(
  hasProjects: boolean,
  teamSettingsOpen: boolean,
  requested: boolean
) {
  const hasActiveModal = useAppStore((state) => state.activeModal !== 'none')
  const onboardingVisible = useAppStore((state) => state.contextualToursOnboardingVisible)
  const settleCatalog = useAppStore((state) => state.awaitLocalRepoCatalogSettlement)
  const [visible, setVisible] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const anotherDialogOpen = hasActiveModal || onboardingVisible || teamSettingsOpen
  const open = (button: HTMLButtonElement) => {
    trigger.current = button
    firstProjectPromptOpened = true
    setVisible(true)
  }

  useEffect(() => {
    if (anotherDialogOpen) {
      trigger.current = null
      setVisible(false)
    }
  }, [anotherDialogOpen])

  useEffect(() => {
    if (hasProjects && requested) {
      clearFirstWallProjectRequest()
    }
    if (
      hasProjects ||
      hasActiveModal ||
      onboardingVisible ||
      teamSettingsOpen ||
      (firstProjectPromptOpened && !requested)
    ) {
      return
    }
    let cancelled = false
    void settleCatalog()
      .then(() => {
        const state = useAppStore.getState()
        if (cancelled || state.activeModal !== 'none' || state.contextualToursOnboardingVisible) {
          return
        }
        if ((requested || !firstProjectPromptOpened) && !state.repos.some(isWallRowVisible)) {
          firstProjectPromptOpened = true
          setVisible(true)
        }
        if (requested) {
          clearFirstWallProjectRequest()
        }
      })
      .catch(() => {
        // Catalog load failures are reported by the catalog owner.
      })
    return () => {
      cancelled = true
    }
  }, [hasActiveModal, hasProjects, onboardingVisible, requested, settleCatalog, teamSettingsOpen])

  return {
    open,
    visible: visible && !anotherDialogOpen,
    guideReady: !visible && !hasActiveModal && (hasProjects || firstProjectPromptOpened),
    close: () => setVisible(false),
    restoreFocus: (event: Event) => {
      const state = useAppStore.getState()
      if (state.activeModal !== 'none' || state.contextualToursOnboardingVisible) {
        event.preventDefault()
      } else if (trigger.current?.isConnected) {
        event.preventDefault()
        trigger.current.focus()
      }
      trigger.current = null
    },
    add: (entryRequest: AddRepoDialogEntryRequest) => {
      trigger.current = null
      setVisible(false)
      useAppStore.getState().openModal('add-repo', { stayOnProjectWall: true, entryRequest })
    }
  }
}

export function FirstWallProjectDialog({
  onClose,
  onAdd,
  onCloseAutoFocus
}: {
  onClose: () => void
  onAdd: (request: AddRepoDialogEntryRequest) => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const sourceHeading = useId()
  const urlId = useId()
  const [step, setStep] = useState<'type' | 'source'>('type')
  const [projectType, setProjectType] = useState('personal')
  const [source, setSource] = useState('git')
  const [url, setUrl] = useState('')
  const [folder, setFolder] = useState<Extract<
    AddRepoDialogEntryRequest,
    { kind: 'picked-local-paths' }
  > | null>(null)
  const [picking, setPicking] = useState(false)
  const nextStepFocus = useRef<HTMLDivElement>(null)

  const changeStep = (next: typeof step) => {
    setStep(next)
    requestAnimationFrame(() => {
      nextStepFocus.current
        ?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
        ?.focus()
    })
  }

  const pickFolder = async () => {
    setPicking(true)
    try {
      await launchAddProjectMenuAction({
        action: 'browse',
        hostId: LOCAL_EXECUTION_HOST_ID,
        onOpenEntryRequest: (request) => {
          if (request.kind === 'picked-local-paths') {
            setFolder(request)
          }
        }
      })
    } catch (error) {
      notifyWorkbenchError('选择本地目录失败', error)
    } finally {
      setPicking(false)
    }
  }

  const request = source === 'git' ? url.trim() : folder
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-[600px]"
        busy={picking}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>添加第一个项目</DialogTitle>
          <DialogDescription id={sourceHeading}>
            {step === 'type' ? '你想添加哪类项目？' : '选择项目来源'}
          </DialogDescription>
        </DialogHeader>
        <div ref={nextStepFocus} className="grid gap-4">
          {step === 'type' ? (
            <>
              <RadioGroup
                aria-labelledby={sourceHeading}
                layout="cards"
                value={projectType}
                onValueChange={setProjectType}
              >
                <RadioGroupItem variant="card" value="personal">
                  <span className="block font-medium">个人项目</span>
                  <span className="block text-sm text-muted-foreground">
                    在本机管理项目和工作区
                  </span>
                </RadioGroupItem>
                <RadioGroupItem variant="card" value="team">
                  <span className="block font-medium">团队项目</span>
                  <span className="block text-sm text-muted-foreground">与团队成员协作</span>
                </RadioGroupItem>
              </RadioGroup>
              <DialogFooter>
                <Button onClick={() => changeStep('source')}>下一步</Button>
              </DialogFooter>
            </>
          ) : (
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                if (projectType === 'personal' && request && !picking) {
                  onAdd(
                    typeof request === 'string'
                      ? createCloneEntryRequest(LOCAL_EXECUTION_HOST_ID, request)
                      : request
                  )
                }
              }}
            >
              <RadioGroup
                aria-labelledby={sourceHeading}
                layout="cards"
                value={source}
                onValueChange={setSource}
                disabled={picking}
              >
                <RadioGroupItem variant="card" value="git">
                  Git 仓库
                </RadioGroupItem>
                <RadioGroupItem variant="card" value="local">
                  本地目录
                </RadioGroupItem>
              </RadioGroup>
              {source === 'git' ? (
                <div className="grid gap-2">
                  <label htmlFor={urlId} className="text-sm font-medium">
                    Git URL
                  </label>
                  <Input
                    id={urlId}
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    autoComplete="off"
                  />
                </div>
              ) : (
                <div className="grid justify-items-start gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={picking}
                    onClick={() => void pickFolder()}
                  >
                    选择目录
                  </Button>
                  {folder && (
                    <ul className="scrollbar-sleek max-h-24 w-full overflow-auto break-all text-sm text-muted-foreground">
                      {folder.paths.map((path) => (
                        <li key={path}>{path}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {projectType === 'team' && (
                <p className="text-sm text-muted-foreground">团队项目的首次设置尚未开放。</p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={picking}
                  onClick={() => changeStep('type')}
                >
                  返回
                </Button>
                {projectType === 'personal' && (
                  <Button type="submit" disabled={!request || picking}>
                    {source === 'git' ? '继续克隆' : '添加项目'}
                  </Button>
                )}
              </DialogFooter>
            </form>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
