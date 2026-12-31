import { ErrorDetails } from '../error-feedback'
import { MinutesComparison } from '../version-cycle/MinutesComparison'
import type { AcceptanceMaterial } from '../../../../shared/workbench/version-material'
import type { MaterialDraft, MaterialDraftController } from '../version-cycle/material-draft'

/** 同处修改和缺失基线保留双方内容，采用远端前必须成功复制本地输入。 */
export function AcceptanceNotices({
  error,
  recoveryError,
  draft,
  controller,
  setError,
  onRetrySave,
  onRemoteDeleted
}: {
  error: string | null
  recoveryError: string | null
  draft: MaterialDraft<AcceptanceMaterial> | null
  controller: MaterialDraftController<AcceptanceMaterial>
  setError(message: string): void
  onRetrySave(): void
  onRemoteDeleted(): void
}) {
  return (
    <>
      {recoveryError && (
        <p className="va-error" role="status">
          {recoveryError}
        </p>
      )}
      {(error || draft?.error) && (
        <ErrorDetails
          className="va-error"
          summary="验收操作未完成 · 查看详情"
          detail={error ?? draft?.error}
        />
      )}
      {draft?.notice && (
        <p role="status" className="acc-notice">
          {draft.notice}
        </p>
      )}
      {draft && draft.remote !== undefined && (
        <details className="va-conflict">
          <summary>远端材料已变化，本地输入已保留</summary>
          {draft.remote ? (
            <>
              <MinutesComparison
                local={draft.document.minutes}
                remote={draft.remote.document.minutes}
              />
              <button
                className="wb-btn wb-btn-sm"
                onClick={() => {
                  const current = draft
                  // 必须复制成功才采用远端:这条链的语义是「本地输入已存进剪贴板,
                  // 可以安全丢掉草稿」。写不成功就 reject,停在 catch 里保住草稿。
                  void window.api.ui
                    .writeClipboardText(JSON.stringify(current.document, null, 2))
                    .then(() => {
                      if (controller.value !== current) {
                        throw new Error('复制期间草稿已变化，保留当前输入；请重新复制后采用远端。')
                      }
                      if (current.remote) {
                        controller.useRemote(current.remote)
                      }
                    })
                    .catch((reason) => setError(String(reason)))
                }}
              >
                复制本地草稿并采用远端
              </button>
              <button
                className="wb-btn wb-btn-sm"
                onClick={() => {
                  if (draft.remote) {
                    controller.useMerged(draft.document, draft.remote.revision)
                  }
                }}
              >
                保留当前输入
              </button>
            </>
          ) : (
            <button
              className="wb-btn wb-btn-sm"
              onClick={() => {
                const current = draft
                void window.api.ui
                  .writeClipboardText(JSON.stringify(current.document, null, 2))
                  .then(() => {
                    // 与采用远端分支同款守卫:复制期间草稿再变化时,不能把未入
                    // 剪贴板的新输入随「删除重读」清掉。
                    if (controller.value !== current) {
                      throw new Error('复制期间草稿已变化，保留当前输入；请重新复制后继续。')
                    }
                    onRemoteDeleted()
                  })
                  .catch((reason) => setError(String(reason)))
              }}
            >
              复制本地草稿（宿主材料已删除）
            </button>
          )}
        </details>
      )}
      {draft?.error && draft.remote === undefined && (
        <button className="wb-btn wb-btn-sm" onClick={onRetrySave}>
          重试保存
        </button>
      )}
    </>
  )
}
