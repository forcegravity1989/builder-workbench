import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { getProjectReviewDirection, type ProjectReviewScope } from './project-review-direction-port'
import { useProjectReviewDirection } from './ProjectReviewDirection'

export function ProjectReviewRemoteSettings({
  scope,
  readOnly
}: {
  scope: ProjectReviewScope
  readOnly: boolean
}) {
  const { direction, failure } = useProjectReviewDirection(scope, true)
  const [saved, setSaved] = useState<typeof direction>(null)
  const [draft, setDraft] = useState<{ target: string; publish: string } | null>(null)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const current = saved ?? direction
  if (!current) {
    return failure ? <p role="status">{failure}</p> : <p>正在读取项目远端…</p>
  }
  if (current.remotes.length < 2 && !current.manual) {
    return null
  }
  const selection = draft ?? {
    target: current.target ?? '',
    publish: current.publish ?? ''
  }
  const save = async (value: typeof selection | null) => {
    if (readOnly) {
      return
    }
    setPending(true)
    try {
      const next = await getProjectReviewDirection(scope, value)
      setSaved(next)
      setDraft(null)
      setFeedback(next.error ?? '设置已保存到本机')
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : String(error))
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="grid gap-2" data-settings-section="project-review-remotes">
      <p className="text-xs text-muted-foreground">
        {readOnly
          ? '这里显示项目所在主机的提交方向。请在所属主机修改。'
          : '优先根据 origin 和 upstream 推荐。CodeHub 可用仓库地址中的工号辅助推荐。同仓提交且无法自动判断时，两处都选 origin 可沿用原提交方式。修改只对本机的此项目生效。'}
      </p>
      <div className="wb-config-fields">
        <label>
          <span>主仓</span>
          <select
            className="min-w-0 rounded-md border bg-background p-1.5"
            value={selection.target}
            disabled={pending || readOnly}
            onChange={(event) => setDraft({ ...selection, target: event.target.value })}
          >
            <option value="">选择远端</option>
            {current.remotes
              .filter((remote) => remote.repository)
              .map(({ name, repository }) => (
                <option key={name} value={name}>
                  {repository} · {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          <span>我的推送仓</span>
          <select
            className="min-w-0 rounded-md border bg-background p-1.5"
            value={selection.publish}
            disabled={pending || readOnly}
            onChange={(event) => setDraft({ ...selection, publish: event.target.value })}
          >
            <option value="">选择远端</option>
            {current.remotes
              .filter((remote) => remote.pushRepository)
              .map(({ name, pushRepository }) => (
                <option key={name} value={name}>
                  {pushRepository} · {name}
                </option>
              ))}
          </select>
        </label>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="xs"
            disabled={
              pending ||
              !draft ||
              !selection.target ||
              !selection.publish ||
              (selection.target === selection.publish && selection.target !== 'origin')
            }
            onClick={() => void save(selection)}
          >
            保存设置
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={pending || !current.manual}
            onClick={() => void save(null)}
          >
            恢复自动推荐
          </Button>
        </div>
      )}
      {(feedback || current.error) && <p role="status">{feedback || current.error}</p>}
    </div>
  )
}
