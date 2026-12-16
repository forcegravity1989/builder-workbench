import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  PlanningMaterialSchema,
  type PlanningMaterial
} from '../../../../shared/workbench/version-material'
import { validatePlanningVersion } from '../../../../shared/workbench/version-document'
import type { VersionMaterialCandidate } from '../../../../shared/workbench/version-material-request'
import type { nativeVersionMaterialPort } from '../version-material-port'
import { MaterialDraftController, type MaterialDraft } from '../version-cycle/material-draft'
import {
  useMaterialAutosave,
  type MaterialAutosaveOptions
} from '../version-cycle/use-material-autosave'
import { isWorkspaceGoneError, workspaceGoneMessage } from '../error-feedback'

export function planningDraftKey(scopeKey: string, version: string) {
  return `workbench.plan.draft:${scopeKey}:${encodeURIComponent(version)}`
}

export function usePlanningMaterial(
  port: ReturnType<typeof nativeVersionMaterialPort> | null,
  scopeKey: string,
  autosave?: MaterialAutosaveOptions<PlanningMaterial>
) {
  const [versions, setVersions] = useState<VersionMaterialCandidate[]>([])
  const [draft, setDraft] = useState<MaterialDraft<PlanningMaterial> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const selection = useRef({ value: 0 })
  const listRequest = useRef({ value: 0 })
  // Set once the scope stops resolving (worktree deleted): every later poll would fail the same
  // way, so the intervals stand down instead of refreshing a dead error (#727). Latched on two
  // consecutive misses: a single `selector_not_found` can be a transient rejected scan, which the
  // native contract treats as a real answer, and latching on one would freeze a self-healing
  // poller on a live workspace.
  const gone = useRef(false)
  const listGoneMisses = useRef(0)
  const refreshGoneMisses = useRef(0)
  const [persistError, setPersistError] = useState<string | null>(null)
  const current = useRef({ port, scopeKey })
  current.current = { port, scopeKey }
  const isCurrent = useCallback(
    () => current.current.port === port && current.current.scopeKey === scopeKey,
    [port, scopeKey]
  )
  const controller = useMemo(
    () =>
      port
        ? new MaterialDraftController<PlanningMaterial>(
            {
              async read(version) {
                const snapshot = await port.read(version)
                return snapshot
                  ? { ...snapshot, document: PlanningMaterialSchema.parse(snapshot.document) }
                  : null
              },
              async save(input) {
                const snapshot = await port.save(input)
                return { ...snapshot, document: PlanningMaterialSchema.parse(snapshot.document) }
              }
            },
            (value) => {
              if (!isCurrent()) {
                return
              }
              setDraft(value)
              if (!value) {
                return
              }
              try {
                localStorage.setItem(
                  planningDraftKey(scopeKey, value.document.version),
                  JSON.stringify(value)
                )
                setPersistError(null)
              } catch {
                setPersistError('本机草稿恢复不可用，请保存后再离开。')
              }
            }
          )
        : null,
    [port, scopeKey, isCurrent]
  )

  const list = useCallback(async () => {
    if (!port) {
      return
    }
    const request = ++listRequest.current.value
    try {
      const items = await port.list()
      if (isCurrent() && request === listRequest.current.value) {
        listGoneMisses.current = 0
        setVersions((previous) =>
          JSON.stringify(previous) === JSON.stringify(items) ? previous : items
        )
      }
    } catch (reason) {
      if (isCurrent() && request === listRequest.current.value) {
        if (isWorkspaceGoneError(reason)) {
          listGoneMisses.current += 1
          if (listGoneMisses.current >= 2) {
            gone.current = true
            setError(workspaceGoneMessage())
          }
        } else {
          listGoneMisses.current = 0
          setError(reason instanceof Error ? reason.message : '无法列出版本')
        }
      }
    }
  }, [port, isCurrent])

  useEffect(() => {
    selection.current.value++
    controller?.clear()
    gone.current = false
    listGoneMisses.current = 0
    refreshGoneMisses.current = 0
    setDraft(null)
    setVersions([])
    setError(null)
    setPersistError(null)
    setBusy(false)
    void list()
    const stopPolling = installWindowVisibilityInterval({
      run: () => {
        if (!gone.current) {
          void list()
        }
      },
      intervalMs: 5000
    })
    const selections = selection.current
    const lists = listRequest.current
    return () => {
      stopPolling()
      selections.value++
      lists.value++
      controller?.clear()
    }
  }, [list, controller])

  const select = useCallback(
    async (version: string) => {
      if (!port || !controller) {
        return undefined
      }
      const token = ++selection.current.value
      controller.clear()
      gone.current = false
      listGoneMisses.current = 0
      refreshGoneMisses.current = 0
      setBusy(true)
      setError(null)
      try {
        validatePlanningVersion(version)
        const snapshot = await port.read(version)
        if (!isCurrent() || token !== selection.current.value) {
          return undefined
        }
        let restored: MaterialDraft<PlanningMaterial> | null = null
        const raw = localStorage.getItem(planningDraftKey(scopeKey, version))
        if (raw) {
          const candidate = JSON.parse(raw)
          const document = PlanningMaterialSchema.parse(candidate.document)
          if (
            document.version === version &&
            typeof candidate.dirty === 'boolean' &&
            (candidate.expectedRevision === null ||
              /^sha256:[a-f0-9]{64}$/.test(candidate.expectedRevision))
          ) {
            restored = {
              document,
              dirty: candidate.dirty,
              expectedRevision: candidate.expectedRevision
            }
          } else {
            throw new Error('本机草稿格式无法读取，保留原草稿待核。')
          }
        }
        if (!snapshot && !restored?.dirty) {
          throw new Error('该版本材料不存在；未创建替代文件。')
        }
        const document = snapshot
          ? PlanningMaterialSchema.parse(snapshot.document)
          : restored?.document
        if (!document) {
          throw new Error('该版本材料不存在；未创建替代文件。')
        }
        controller.restore(
          restored?.dirty
            ? {
                ...restored,
                ...(!snapshot || snapshot.revision !== restored.expectedRevision
                  ? {
                      remote: snapshot ? { ...snapshot, document } : null,
                      error: '文件与待保存草稿不同，请核对。'
                    }
                  : {})
              }
            : { document, expectedRevision: snapshot?.revision ?? null, dirty: false }
        )
        return controller.value?.document
      } catch (reason) {
        if (isCurrent() && token === selection.current.value) {
          setError(reason instanceof Error ? reason.message : '无法读取版本')
        }
        return undefined
      } finally {
        if (isCurrent() && token === selection.current.value) {
          setBusy(false)
        }
      }
    },
    [port, controller, scopeKey, isCurrent]
  )

  const selectedVersion = draft?.document.version
  const clear = useCallback(() => {
    selection.current.value++
    controller?.clear()
    gone.current = false
    listGoneMisses.current = 0
    refreshGoneMisses.current = 0
    setBusy(false)
    setError(null)
  }, [controller])
  useEffect(() => {
    if (!controller || !selectedVersion) {
      return
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => {
        if (gone.current) {
          return
        }
        const token = selection.current.value
        void controller
          .refresh()
          .then(() => {
            if (isCurrent() && token === selection.current.value) {
              refreshGoneMisses.current = 0
            }
          })
          .catch((reason) => {
            if (isCurrent() && token === selection.current.value) {
              if (isWorkspaceGoneError(reason)) {
                refreshGoneMisses.current += 1
                if (refreshGoneMisses.current >= 2) {
                  gone.current = true
                  setError(workspaceGoneMessage())
                }
              } else {
                refreshGoneMisses.current = 0
                setError(String(reason))
              }
            }
          })
      },
      intervalMs: 5000
    })
    return stopPolling
  }, [controller, selectedVersion, isCurrent])

  const saving = useMaterialAutosave({
    controller,
    draft,
    options: autosave,
    isCurrent,
    selection,
    onSaved: list
  })

  const edit = useCallback(
    (document: PlanningMaterial) => {
      const currentDocument = controller?.value?.document
      if (!currentDocument || currentDocument.version !== document.version) {
        setError('计划材料已变化，输入未覆盖新材料，请重新核对。')
        return
      }
      controller.edit(document)
    },
    [controller]
  )
  const refresh = useCallback(() => controller?.refresh(), [controller])
  // Effect-time guards must read the live controller value: a same-commit
  // re-select clears it after the render closure was captured (#767).
  const liveDraft = useCallback(() => controller?.value ?? null, [controller])

  return {
    versions,
    draft,
    error: error ?? persistError,
    busy: busy || saving.saving,
    select,
    clear,
    list,
    edit,
    refresh,
    liveDraft,
    save: saving.save,
    flush: saving.flush,
    useRemote: () => {
      if (draft?.remote) {
        controller?.useRemote(draft.remote)
      }
    },
    /** Explicitly discard a stale draft only after host read and cache removal both succeed. */
    discardLocal: async () => {
      if (!port || !controller?.value) {
        return
      }
      const original = controller.value
      const version = original.document.version
      const token = selection.current.value
      setBusy(true)
      setError(null)
      try {
        const snapshot = await port.read(version)
        if (!isCurrent() || token !== selection.current.value) {
          return
        }
        if (controller.value !== original) {
          throw new Error('读取期间内容已变化，本地输入已保留，请核对后重试。')
        }
        const document = snapshot ? PlanningMaterialSchema.parse(snapshot.document) : null
        try {
          localStorage.removeItem(planningDraftKey(scopeKey, version))
        } catch {
          throw new Error('无法清理本机草稿，输入已保留，请重试。')
        }
        setPersistError(null)
        if (snapshot && document) {
          controller.restore({
            document,
            expectedRevision: snapshot.revision,
            dirty: false
          })
        } else {
          controller.clear()
        }
      } catch (reason) {
        if (isCurrent() && token === selection.current.value) {
          setError(reason instanceof Error ? reason.message : '无法重读材料')
        }
      } finally {
        if (isCurrent() && token === selection.current.value) {
          setBusy(false)
        }
      }
    },
    useMerged: (document: PlanningMaterial) => {
      if (draft?.remote) {
        controller?.useMerged(document, draft.remote.revision)
      }
    }
  }
}
