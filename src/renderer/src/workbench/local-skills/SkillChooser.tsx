import { botReadsLocalSkill } from '../../../../shared/bots/bot-local-skills'
import type { BotAgent } from '../../../../shared/bot-types'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { matches, sourceLabel, useCatalog, useFavorites, type LocalSkill } from './catalog'
import { Favorite } from './Favorite'

type BotSelection = {
  value: string[]
  onChange: (ids: string[]) => void
  projectNames?: string[]
  provider: BotAgent
}
type Target = 'codex' | 'claude'
function key(skill: LocalSkill) {
  return skill.path.split(/[\\/]/).pop()?.toLowerCase()
}
export function SkillChooser({
  bot,
  close,
  refresh,
  initialSource = 'all'
}: {
  initialSource?: string
  bot?: BotSelection
  close: () => void
  refresh?: () => void
}) {
  const { items, error, loading, retry } = useCatalog(true)
  const [ids, select] = useState(bot?.value ?? [])
  const [query, search] = useState('')
  const [target, setTarget] = useState<Target>(initialSource === 'codex' ? 'claude' : 'codex')
  const [source, setSource] = useState(initialSource)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Record<string, string>>({})
  const favorites = useFavorites()
  const selected = ids.map((id) => items.find((x) => x.id === id))
  const sources = [...new Set(items.map((x) => x.source))]
  const filter = sources.find((id) => id === source) ?? 'all'
  const available = items
    .filter(
      (x) => !ids.includes(x.id) && (filter === 'all' || x.source === filter) && matches(x, query)
    )
    .sort((a, b) => Number(favorites.has(b.path)) - Number(favorites.has(a.path)))
  function sameName(x: LocalSkill, y: LocalSkill) {
    return x.name.toLowerCase() === y.name.toLowerCase() || (!bot && key(x) === key(y))
  }
  function reason(x: LocalSkill) {
    if (results[x.id] === '已复制') {
      return '已复制'
    }
    if (
      !bot &&
      items.some(
        (y) =>
          y.sourceKind === 'home' &&
          y.readers !== 'borrowers' &&
          (y.source === target || (target === 'codex' && y.source === 'agent-skills')) &&
          sameName(x, y)
      )
    ) {
      return '目标已有同名技能，保留原件'
    }
    if (selected.some((y) => y && y.id !== x.id && sameName(x, y))) {
      return '已选同名技能，请先取消原选择'
    }
    if (bot && ids.length >= 30 && !ids.includes(x.id)) {
      return '最多选择 30 项'
    }
    return ''
  }
  function reminder(x: LocalSkill) {
    if (!bot) {
      return ''
    }
    if (bot.projectNames?.some((name) => name.toLowerCase() === x.name.toLowerCase())) {
      return '已关联项目有同名技能，Bot 优先使用项目版本'
    }
    if (items.some((y) => y.id !== x.id && sameName(x, y) && botReadsLocalSkill(bot.provider, y))) {
      return '默认智能体已有同名技能，请核对来源'
    }
    return ''
  }
  async function apply() {
    if (bot) {
      bot.onChange(ids)
      close()
      return
    }
    setBusy(true)
    const failed: string[] = []
    const messages: Record<string, string> = { ...results }
    for (const id of ids) {
      try {
        await window.api.localSkills.copy(id, target)
        messages[id] = '已复制'
      } catch (e) {
        failed.push(id)
        messages[id] = String(e).split('Error: ').pop() || '复制失败'
      }
    }
    if (failed.length < ids.length) {
      refresh?.()
      retry()
    }
    select(failed)
    setResults(messages)
    setBusy(false)
  }
  function row(x: LocalSkill) {
    const checked = ids.includes(x.id)
    const blocked = reason(x)
    const note = results[x.id] || blocked || reminder(x)
    return (
      <div key={x.id} className="flex items-center gap-2 border-b py-2">
        <label className="flex min-w-0 flex-1 items-start gap-3 text-sm" title={x.path}>
          <input
            type="checkbox"
            className="mt-1"
            checked={checked}
            disabled={busy || (!checked && !!blocked)}
            onChange={() => select(checked ? ids.filter((i) => i !== x.id) : [...ids, x.id])}
          />
          <span className="min-w-0 break-words">
            <span className="font-medium">{x.name}</span>{' '}
            <small className="text-muted-foreground">
              {sourceLabel(x.source)}
              {x.bundled ? ' · 随附' : ''}
            </small>
            <span className="line-clamp-2 text-xs text-muted-foreground" title={x.description}>
              {x.description}
            </span>
            {items.some((y) => y.id !== x.id && y.name.toLowerCase() === x.name.toLowerCase()) && (
              <span className="block break-all text-xs text-muted-foreground">{x.path}</span>
            )}
            {note && <span className="block text-xs text-amber-600">{note}</span>}
          </span>
        </label>
        <Favorite path={x.path} favorites={favorites} />
      </div>
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close()
        }
      }}
    >
      <DialogContent
        busy={busy}
        className="sm:max-w-xl"
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault()
          }
        }}
      >
        <DialogTitle>{bot ? '选择本机技能' : '复制本机技能'}</DialogTitle>
        <DialogDescription>
          {bot
            ? '仅此 Bot 引用原目录，不复制到全局。保存后，已有会话在下一轮收到变更。'
            : '复制整个技能目录，包含其中的配置和隐藏文件。目标已有同名技能时不会覆盖。副本不自动更新。'}
          {!bot && target === 'codex' ? ' Codex 使用通用目录，其他兼容工具也可发现。' : ''}
        </DialogDescription>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <select
            aria-label="来源"
            className="rounded-md border bg-background p-2"
            disabled={busy}
            value={filter}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="all">全部来源（{items.length}）</option>
            {sources.map((id) => (
              <option key={id} value={id}>
                {sourceLabel(id)}（{items.filter((x) => x.source === id).length}）
              </option>
            ))}
          </select>
          {!bot && (
            <>
              复制到
              <select
                aria-label="目标"
                className="rounded-md border bg-background p-2"
                disabled={busy}
                value={target}
                onChange={(e) => {
                  setTarget(e.target.value as Target)
                  select([])
                  setResults({})
                }}
              >
                <option value="codex">Codex（共享 .agents）</option>
                <option value="claude">Claude</option>
              </select>
            </>
          )}
        </div>
        <Input
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="搜索技能名称、用途或来源"
        />
        <div className="h-[min(42vh,360px)] scrollbar-sleek overflow-y-auto text-sm">
          {loading ? (
            '正在读取本机技能…'
          ) : error ? (
            <Button variant="outline" type="button" onClick={retry}>
              {error}
            </Button>
          ) : (
            <>
              {!!ids.length && <strong>已选 {ids.length}</strong>}
              {selected.map((x, i) =>
                x ? (
                  row(x)
                ) : (
                  <Button
                    type="button"
                    key={ids[i]}
                    variant="outline"
                    onClick={() => select(ids.filter((id) => id !== ids[i]))}
                  >
                    来源失效 · 移除 {i + 1}
                  </Button>
                )
              )}
              {available.map(row)}
              {!available.length && (
                <p className="py-4 text-muted-foreground">
                  没有更多匹配的技能，请检查来源目录和读取权限
                </p>
              )}
            </>
          )}
        </div>
        <DialogFooter>
          <span role="status" className="mr-auto self-center text-xs">
            {Object.keys(results).length
              ? `已复制 ${Object.values(results).filter((x) => x === '已复制').length} 项，失败 ${
                  Object.values(results).filter((x) => x !== '已复制').length
                } 项`
              : null}
          </span>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {Object.keys(results).length ? '关闭' : '取消'}
          </Button>
          <Button
            type="button"
            disabled={loading || !!error || busy || (!bot && !ids.length)}
            onClick={() => void apply()}
          >
            {busy ? '复制中…' : bot ? '确定' : '复制'}（{ids.length}）
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
