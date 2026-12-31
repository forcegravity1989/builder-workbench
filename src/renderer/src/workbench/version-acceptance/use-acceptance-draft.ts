import { isWorkspaceGoneError, logWorkbenchError, workspaceGoneMessage } from '../error-feedback'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { VersionDocumentPort } from '../../../../shared/workbench/version-document'
import {
  AcceptanceMaterialSchema,
  type AcceptanceMaterial
} from '../../../../shared/workbench/version-material'
import { MaterialDraftController, type MaterialDraft } from '../version-cycle/material-draft'
import { persistMaterial, recoverMaterial } from '../version-cycle/material-recovery'
import { mergeConcurrentAcceptance } from './acceptance-merge'

/** Version-scoped UI recovery is disposable; authoritative writes use the host CAS transaction. */
export function useAcceptanceDraft(
  key: string,
  port: VersionDocumentPort<AcceptanceMaterial>,
  selectedVersion?: string,
  materialRefresh = 0
) {
  const [initializationSuppressed, setInitializationSuppressed] = useState(false)
  const [loadedRefresh, setLoadedRefresh] = useState(-1)
  const [loadedVersion, setLoadedVersion] = useState<string | null>(null)
  const [draft, setDraft] = useState<MaterialDraft<AcceptanceMaterial> | null>(null)
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const recovery = useRef({ request: 0 }).current
  const controller = useMemo(
    () =>
      new MaterialDraftController(
        port,
        (value) => {
          setDraft(value)
          try {
            persistMaterial(key, value)
            setRecoveryError(null)
          } catch {
            setRecoveryError('本机草稿恢复不可用，请保存后再离开。')
          }
        },
        mergeConcurrentAcceptance
      ),
    [port, key]
  )
  useEffect(() => {
    if (!materialRefresh) {
      return
    }
    let current = true
    void controller.refresh().catch((reason) => {
      if (current) {
        logWorkbenchError('验收材料读取失败', reason)
        // A gone scope cannot be fixed by refreshing: say what happened instead of inviting a
        // retry loop against a deleted worktree (#727).
        setRecoveryError(
          isWorkspaceGoneError(reason) ? workspaceGoneMessage() : '验收材料读取失败，可刷新重试。'
        )
      }
    })
    return () => {
      current = false
    }
  }, [controller, materialRefresh])
  useEffect(() => {
    if (!selectedVersion) {
      return
    }
    if (controller.value) {
      setLoadedVersion(selectedVersion)
      setLoadedRefresh(materialRefresh)
      return
    }
    let current = true
    const request = ++recovery.request
    void port
      .read(selectedVersion)
      .then((saved) => {
        if (current && request === recovery.request) {
          setLoadedVersion(selectedVersion)
          setLoadedRefresh(materialRefresh)
        }
        if (current && request === recovery.request && !controller.value) {
          const restored = recoverMaterial(key, selectedVersion, saved, (value) =>
            AcceptanceMaterialSchema.parse(value)
          )
          if (restored) {
            controller.restore(restored)
            if (restored.remote && restored.base) {
              void controller
                .refresh()
                .catch(() => setRecoveryError('材料已更新，已保留你的输入。'))
            }
          }
        }
      })
      .catch((reason) => {
        if (current && request === recovery.request) {
          logWorkbenchError('宿主验收草稿读取失败', reason)
          setRecoveryError('宿主验收草稿读取失败，可重新读取。')
        }
      })
    return () => {
      current = false
    }
  }, [controller, key, port, selectedVersion, recovery, materialRefresh])
  return {
    draft,
    loadedVersion,
    loadedRefresh,
    initializationSuppressed,
    controller,
    recoveryError,
    async refresh() {
      if (controller.value) {
        return controller.refresh()
      }
      if (!selectedVersion) {
        return
      }
      const request = ++recovery.request
      const saved = await port.read(selectedVersion)
      if (request !== recovery.request || controller.value) {
        return
      }
      setRecoveryError(null)
      setLoadedVersion(selectedVersion)
      setLoadedRefresh(materialRefresh)
      const restored = recoverMaterial(key, selectedVersion, saved, (value) =>
        AcceptanceMaterialSchema.parse(value)
      )
      if (restored) {
        controller.restore(restored)
        if (restored.remote && restored.base) {
          await controller.refresh()
        }
      }
    },
    clear() {
      recovery.request++
      setInitializationSuppressed(true)
      controller.clear()
      setRecoveryError(null)
      try {
        sessionStorage.removeItem(key)
      } catch {
        setRecoveryError('本机恢复内容无法清除，请保持页面打开并保存到宿主。')
      }
    }
  }
}
