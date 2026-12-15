import '@/assets/main.css'
import '@/workbench/workbench-tokens.css'
import './style.css'
import { RailPageSecondaryButton } from '@/components/rail-page/RailPageHeader'
import { Copy as CopyIcon } from 'lucide-react'
import React, { useState as state } from 'react'
import { createRoot } from 'react-dom/client'
import { RailPage, RailPageScroll } from '@/components/rail-page/RailPage'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  LayoutGrid,
  PackageCheck,
  LayoutDashboard,
  List,
  CalendarClock,
  BookOpen,
  Settings,
  Ellipsis,
  ChevronRight,
  X,
  Check,
  ArrowLeft,
  Pencil,
  Plus,
  Bot,
  Star,
  TriangleAlert,
  Sun,
  Moon,
  Server,
  RotateCcw,
  Monitor
} from 'lucide-react'
const net = '网络智能体工作台',
  cc = 'Claude',
  cx = 'Codex',
  inner = '内置',
  agents = '通用目录'
const data = [
  ['例会纪要', 'meeting-minutes', '从会议记录整理议题、决定和待办。'],
  ['会议室预订', 'meeting-room-daemon', '查询空闲会议室，按时间和人数预订。'],
  ['网页访问', 'web-access', '读取网页内容，提取页面中的信息。'],
  ['提交改进建议', 'submit-improvement', '整理使用反馈，提交给维护团队。'],
  ['例会纪要', 'meeting-minutes', '整理会议纪要和后续行动。', cc],
  ['网页访问', 'web-access', '读取网页中的信息。', cc],
  ['查找技能', 'agentcenter-skill-finder', '按任务查找可用技能。', cc],
  ['Git 辅助', 'git-ai', '辅助整理代码变更。', cc],
  ['纪要工作区', 'meeting-minutes-workspace', '按会议归档纪要。', cc],
  ...['改进 Workbench', '刷新指标', '版本验收', '周计划'].map((x, i) => [
    x,
    ['improve-workbench', 'metrics-refresh', 'version-acceptance', 'week-planning'][i],
    '供支持通用技能目录的智能体发现。',
    agents
  ]),
  ...'agentic_research agentic_research_planpattern browser docx eisdp-website-operation geo-polygon-map gtsllm-agent-cli pdf ppt-from-image pptx presentation scheduled-task send-email skill-creator video-analysis welink-cli-built-in xlsx'
    .split(' ')
    .map((x) => [x, x, '随网络智能体工作台提供。', net, inner]),
  ...Array.from({ length: 220 }, (_, i) => [
    `${['文档整理', '检索资料', '表格分析', '整理日志', '检查变更'][i % 5]} ${i + 1}`,
    `demo-${i + 1}`,
    '批量目录演示',
    i % 2 ? '插件' : '工作区',
    i % 2 ? '插件' : '工作区'
  ])
].map(([name, id, desc, from = net, kind = '主目录'], i) => ({ name, id, desc, from, kind, i }))
const toggle = (a, x) => (a.includes(x) ? a.filter((y) => y !== x) : [...a, x])
const B = ({ primary, ghost, ...props }) => (
  <Button size="sm" variant={primary ? 'default' : ghost ? 'ghost' : 'outline'} {...props} />
)
function Modal({ title, close, children, foot, cls = '' }) {
  const ref = React.useRef(null)
  React.useLayoutEffect(() => {
    let d = ref.current,
      previous = document.activeElement
    d.showModal()
    return () => {
      d.close()
      previous?.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      className={cls}
    >
      <div className="line hd">
        <strong>{title}</strong>
        <B ghost aria-label="关闭" onClick={close}>
          <X />
        </B>
      </div>
      <section>{children}</section>
      {foot && <footer>{foot}</footer>}
    </dialog>
  )
}
import { SkillsPageHeader } from '@/components/skills/catalog/SkillsPageHeader'
import { SkillsFilterToolbar } from '@/components/skills/catalog/SkillsFilterToolbar'
import { SkillRow } from '@/components/skills/catalog/SkillRow'
const create = location.search.endsWith('?create.html'),
  isBot = create || location.search.endsWith('?bot.html'),
  large = location.search.endsWith('?large.html')
const noop = () => {},
  agent = (x) => (x.from === cc ? 'claude' : x.from === agents ? 'agent-skills' : 'codex'),
  kind = (x) => (x.kind === '插件' ? 'plugin' : x.kind === '工作区' ? 'repo' : 'home')
function App() {
  const [dark, theme] = state(false),
    [key, reset] = state(0)
  return (
    <TooltipProvider>
      <div id="frame">
        <Demo
          key={key}
          reset={() => reset(key + 1)}
          dark={dark}
          theme={() => {
            document.documentElement.classList.toggle('dark')
            theme(!dark)
          }}
        />
      </div>
    </TooltipProvider>
  )
}
function Demo({ reset, dark, theme }) {
  const [proposal, show] = state(true),
    [page, P] = state(create ? 'start' : isBot ? 'edit' : 'list'),
    [tab, T] = state('all'),
    [src, F] = state('all'),
    [q, Q] = state(''),
    [chosen, C] = state([]),
    [fav, V] = state([4, 5, 12]),
    [target, A] = state(cx),
    [sent, D] = state({}),
    [modal, H] = state(create ? 'new' : ''),
    [detail, I] = state(0),
    [fail, E] = state(false),
    [results, R] = state([]),
    [msg, N] = state(''),
    [bot, U] = state({ name: '会议助手', who: '协助整理会议记录', agent: cc, ids: [] }),
    [draft, W] = state({ name: '', who: '', agent: cx, ids: [] }),
    [picks, K] = state([]),
    [find, G] = state(''),
    [editing, J] = state(false)
  const copies = Object.keys(sent).map((key, j) => {
    const [from, id] = key.split(':')
    return { ...data.find((x) => x.id === id), from, i: 250 + j }
  })
  const list = [...data.filter((x) => x.i >= 4 && (x.i < 13 || (large && x.i >= 30))), ...copies],
    sc = React.useRef(null)
  const [source, setSource] = state(net),
    [expand, fold] = state(false),
    [stars, setStars] = state(false)
  const candidates = data.filter((x) => x.from === source && (expand || x.kind !== inner))

  function start() {
    C([])
    G('')
    setSource(net)
    A(cx)
    fold(false)
    H('import')
  }

  const match = (x, s) =>
    [x.name, x.id, x.desc].join(' ').toLowerCase().includes(s.trim().toLowerCase())

  const base = candidates.filter((x) => match(x, find)),
    rows = list.filter(
      (x) =>
        (tab === 'all' || kind(x) === tab) &&
        (src === 'all' || src === agent(x)) &&
        match(x, q) &&
        (!stars || fav.includes(x.i))
    )

  const current = list.find((x) => x.i === detail) || data[detail],
    key = (i) => `${target}:${data[i].id}`
  function check(i) {
    const x = data[i]
    if (chosen.some((j) => j !== i && data[j].id === x.id)) {
      return [false, '选中了多个同名来源，请返回只选一个']
    }
    if (x.from === target || sent[key(i)] || (target === cc && [0, 2].includes(i))) {
      return [
        false,
        i === 0 && target === cc
          ? '保留 Claude 的 v0.1.1，不覆盖为 v0.1.2'
          : i === 2 && target === cc
            ? '主文件相同，配套文件有差异。保留原目录'
            : '目标已有同名技能，跳过'
      ]
    }
    if (i === 1 || i === 8) {
      return [false, '依赖 Claude 固定路径或本机环境，需先适配']
    }
    if (x.kind !== '主目录' || x.from === agents) {
      return [false, '需先核对来源权限与运行依赖']
    }
    return [
      true,
      x.id === 'web-access' ? '不复制 config.env，使用前需重新配置' : '复制到用户技能目录，保留来源'
    ]
  }
  function send(ids) {
    const log = { ...sent }
    R(
      ids.map((i) => {
        const [ok, note] = check(i)
        if (!ok || log[key(i)]) {
          return [i, '跳过', ok ? '同名技能已处理' : note]
        }
        if (fail) {
          return [i, '失败', '目录不可写，请检查权限后重试']
        }
        log[key(i)] = true
        return [
          i,
          '已复制',
          data[i].id === 'web-access' ? '请在目标端配置环境变量' : '请在新会话中检查可用性'
        ]
      })
    )
    D(log)
    E(false)
    C([])
    H('result')
  }

  const star = (i) => (
    <B
      ghost
      aria-label={
        (fav.includes(i) ? '移出收藏' : '加入收藏') + (data[i] || list.find((x) => x.i === i)).name
      }
      title={fav.includes(i) ? '移出收藏，保留原文件' : '加入收藏'}
      onClick={() => V(toggle(fav, i))}
    >
      <Star
        style={{ color: fav.includes(i) ? 'var(--primary)' : undefined }}
        fill={fav.includes(i) ? 'currentColor' : 'none'}
      />
    </B>
  )
  const retry = results.filter((r) => r[1] === '失败').map((r) => r[0])
  function picker(b, edit) {
    J(edit)
    G('')
    K(b.ids)
    H('pick')
  }
  const blocked = (x) =>
    x.i === 1 || x.i === 8 || x.kind === inner
      ? '需先适配'
      : picks.some((j) => j !== x.i && data[j].id === x.id)
        ? '已选同名技能'
        : ''
  const b = editing ? bot : draft
  const close = () => H(modal === 'check' ? 'import' : modal === 'pick' && !editing ? 'new' : '')
  const opts = [
    ['claude', 'Claude', '~/.claude/skills'],
    ['agent-skills', 'Agent Skills', '~/.agents/skills'],
    ...(large || list.some((x) => x.from === cx) ? [['codex', 'Codex', '~/.codex/skills']] : [])
  ].map(([id, label, path]) => ({
    id,
    label,
    path,
    count: list.filter((x) => agent(x) === id).length
  }))
  const controls = (
    <div className="line push">
      <B ghost onClick={() => H('about')}>
        评审说明
      </B>
      <B ghost aria-label="切换主题" onClick={theme}>
        {dark ? <Sun /> : <Moon />}
      </B>
      <B ghost aria-label="重置" onClick={reset}>
        <RotateCcw />
      </B>
    </div>
  )
  return (
    <>
      <div className="review">
        <div className="line">
          <strong>
            #1081　{isBot ? (create ? '新建 bot' : '会议助手 › 设置 › 技能') : '技能管理'}
            　/　交互原型
          </strong>
          {controls}
        </div>
        <div className="legend">
          <span>
            <b>Orca 原生</b>　
            {isBot
              ? create
                ? '名称、身份、电脑、智能体'
                : '此 bot 自己的技能、关联项目'
              : '来源分类、智能体筛选、搜索和列表'}
          </span>
          {!isBot && (
            <span>
              <b>Monica 已有</b>　工作台侧栏、隐藏外链分享
            </span>
          )}
          <span className="added">
            <b>本次拟加</b>　{isBot ? '为此 bot 选择本机技能' : '复制本机技能、收藏与复制弹窗'}
          </span>
          {!isBot && (
            <B
              onClick={() => {
                show(!proposal)
                setStars(false)
              }}
            >
              {proposal ? '仅看现状' : '显示提案'}
            </B>
          )}
        </div>
      </div>

      <div className="shell">
        {!isBot && (
          <aside>
            {[
              LayoutGrid,
              PackageCheck,
              LayoutDashboard,
              List,
              CalendarClock,
              BookOpen,
              Ellipsis
            ].map((Icon, i) => (
              <span key={i}>
                <Icon />
              </span>
            ))}
            <span style={{ marginTop: 'auto' }}>
              <Server />
            </span>
            <button aria-label="设置" onClick={() => P('settings')}>
              <Settings />
            </button>
          </aside>
        )}
        {page === 'list' ? (
          <RailPage as="main">
            <SkillsPageHeader
              localAction={
                proposal && (
                  <RailPageSecondaryButton
                    icon={<CopyIcon className="size-3.5" />}
                    label="复制本机技能"
                    title="复制本机技能"
                    onClick={start}
                  />
                )
              }
              skillCount={list.length}
              sourceEntries={opts.map((source) => ({
                source,
                skillCount: source.count,
                status: 'scanned'
              }))}
              scannedSourceCount={opts.length}
              hostLabel="本机"
              refreshing={false}
              onClose={() => P('settings')}
              onRefresh={noop}
              deleteSupported={false}
              deleteUnsupportedReason="仅供预览"
              onManageInstalls={noop}
              onInstallFromLink={noop}
            />
            <SkillsFilterToolbar
              view="catalog"
              favoritesActive={proposal && stars}
              favoriteFilter={
                proposal && (
                  <button
                    aria-pressed={stars}
                    title="只看收藏"
                    aria-label="只看收藏"
                    onClick={() => setStars(!stars)}
                  >
                    <Star size={16} fill={stars ? 'currentColor' : 'none'} />
                  </button>
                )
              }
              onClearFilters={() => {
                T('all')
                F('all')
                Q('')
                setStars(false)
              }}
              filters={{ query: q, sourceKind: tab, agent: src }}
              agentOptions={opts}
              sourceCounts={Object.fromEntries(
                ['home', 'repo', 'bundled', 'plugin'].map((k) => [
                  k,
                  list.filter((x) => kind(x) === k).length
                ])
              )}
              totalCount={list.length}
              resultCount={rows.length}
              sharingEnabled={false}
              onSelectSource={T}
              onFiltersChange={(v) => {
                T(v.sourceKind)
                Q(v.query)
                F(v.agent)
              }}
            />
            <RailPageScroll ref={sc} className="min-h-0 flex-1 overflow-y-auto">
              {rows.map((x) => (
                <div className="line" key={x.i}>
                  <div className="grower">
                    <SkillRow
                      skill={{
                        id: x.from + x.id,
                        skillFilePath: `${x.id}/SKILL.md`,
                        name: x.name,
                        description: x.desc,
                        providers: [agent(x)],
                        installed: true,
                        sourceKind: kind(x),
                        updatedAt: null
                      }}
                      selectionMode={false}
                      focusable
                      onFocus={noop}
                      onKeyDown={noop}
                      onOpenDetail={() => {
                        I(x.i)
                        H('detail')
                      }}
                      onReveal={noop}
                      onDelete={noop}
                      deletable={false}
                      deleteDisabledReason="仅供预览"
                    />
                  </div>
                  <div style={{ width: 46 }}>
                    {proposal && <div className="star">{star(x.i)}</div>}
                  </div>
                </div>
              ))}
              {!rows.length && <div className="empty">没有匹配的技能</div>}
            </RailPageScroll>
          </RailPage>
        ) : page === 'start' ? (
          <div className="pad">
            <B onClick={() => H('new')}>新建 bot</B>
          </div>
        ) : (
          <div className="panel">
            <div className="line crumb">
              <B ghost disabled aria-label="返回">
                <ArrowLeft />
              </B>
              {page === 'edit' && (
                <>
                  {bot.name}
                  <ChevronRight />
                </>
              )}
              设置 <ChevronRight /> 技能
            </div>
            <div className="pad">
              <h2>技能</h2>
              {page === 'settings' ? (
                <B
                  onClick={() => {
                    P('list')
                  }}
                >
                  <BookOpen />
                  {proposal ? '技能' : '打开技能'}
                </B>
              ) : (
                <div className="card">
                  <div>
                    {bot.name} 自己的技能<small>还没有自己的技能</small>
                  </div>
                  <div className="delta">
                    <div className="line">
                      本机技能
                      <B ghost className="push" onClick={() => picker(bot, true)}>
                        <Plus />
                        添加技能
                      </B>
                    </div>
                    {bot.ids.map((i) => (
                      <div className="line" key={i}>
                        {(data[i] || list.find((x) => x.i === i)).name}
                        <small>{data[i].from}</small>
                        <B
                          ghost
                          className="push"
                          aria-label="移除"
                          onClick={() => U({ ...bot, ids: toggle(bot.ids, i) })}
                        >
                          <X />
                        </B>
                      </div>
                    ))}
                    <small>仅为此 bot 追加所选技能，不限制 {bot.agent} 已有的全局技能。</small>
                  </div>
                  <div className="line">
                    项目
                    <B disabled ghost className="push">
                      <Plus />
                      关联项目
                    </B>
                  </div>
                </div>
              )}
              <p role="status">{msg}</p>
            </div>
          </div>
        )}
      </div>
      {modal === 'detail' && (
        <Modal title={current.name} close={close}>
          <p>{current.desc}</p>
          <small>
            {current.from} / {current.id} / SKILL.md
          </small>
        </Modal>
      )}
      {modal === 'import' && (
        <Modal
          title="复制本机技能"
          close={close}
          cls="transfer"
          foot={
            <>
              <B onClick={close}>取消</B>
              <B primary disabled={!chosen.length} onClick={() => H('check')}>
                检查所选技能
              </B>
            </>
          }
        >
          <div className="line">
            从
            <select
              aria-label="复制来源"
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                C([])
                G('')
                A(cx)
                fold(false)
              }}
            >
              <option>{net}</option>
              <option>Claude</option>
            </select>
            复制到
            <select aria-label="目标智能体" value={target} onChange={(e) => A(e.target.value)}>
              {source !== cc && <option>Claude</option>}
              <option>Codex</option>
            </select>
          </div>
          {source === net && (
            <p>
              用户目录共 21 项，其中 17 项与安装包的 SKILL.md 一致。
              <button className="added" onClick={() => fold(!expand)}>
                {expand ? '收起这 17 项' : '展开这 17 项'}
              </button>
            </p>
          )}
          <input
            className="lookup"
            placeholder="搜索来源技能"
            value={find}
            onChange={(e) => G(e.target.value)}
          />
          <div className="bar rail-page-row-gutter line">
            <Checkbox
              aria-label="选择当前列表"
              disabled={!base.length}
              checked={
                base.length > 0 && base.every((x) => chosen.includes(x.i))
                  ? true
                  : base.some((x) => chosen.includes(x.i))
                    ? 'indeterminate'
                    : false
              }
              onCheckedChange={(v) =>
                C(
                  v
                    ? [...new Set([...chosen, ...base.map((x) => x.i)])]
                    : chosen.filter((i) => !base.some((x) => x.i === i))
                )
              }
            />
            <span>{chosen.length ? `已选 ${chosen.length} 项` : `选择 ${base.length} 项`}</span>
          </div>
          {base.map((x) => (
            <label key={x.i} className="item">
              <Checkbox
                aria-label={`选择${x.name}`}
                checked={chosen.includes(x.i)}
                onCheckedChange={() => C(toggle(chosen, x.i))}
              />
              <div>
                {x.name}
                <small>{x.id}</small>
              </div>
            </label>
          ))}
          {!base.length && <p>没有匹配的技能</p>}
        </Modal>
      )}
      {modal === 'check' && (
        <Modal
          title={`复制到 ${target}`}
          close={close}
          foot={
            <>
              <B onClick={close}>返回选择</B>
              <B primary disabled={!chosen.some((i) => check(i)[0])} onClick={() => send(chosen)}>
                确认复制 {chosen.filter((i) => check(i)[0]).length} 项
              </B>
            </>
          }
        >
          <p>
            目标为 {target === cx ? '~/.agents/skills' : '~/.claude/skills'}
            。同名目录会跳过。复制后，其他会话也可能发现该技能。
          </p>
          {chosen.map((i) => (
            <div key={i} className="res">
              <div className="line">
                {check(i)[0] ? <Check /> : <TriangleAlert />}
                {(data[i] || list.find((x) => x.i === i)).name}
                <small>{data[i].from}</small>
                <small className="push">{check(i)[0] ? '可复制' : '跳过'}</small>
              </div>
              <small>{check(i)[1]}</small>
            </div>
          ))}
          {location.hash === '#test' && (
            <label className="line">
              <input type="checkbox" checked={fail} onChange={() => E(!fail)} />
              模拟写入失败
            </label>
          )}
        </Modal>
      )}
      {modal === 'result' && (
        <Modal
          title={`${target} · 复制结果`}
          close={close}
          foot={
            <>
              <B onClick={close}>完成</B>
              {retry.length > 0 && (
                <B primary onClick={() => send(retry)}>
                  重试失败项
                </B>
              )}
            </>
          }
        >
          {results.map(([i, s, n]) => (
            <div key={i} className="res">
              {(data[i] || list.find((x) => x.i === i)).name} · {s}
              <small>{n}</small>
            </div>
          ))}
        </Modal>
      )}
      {modal === 'new' && (
        <Modal
          title="新建 bot"
          cls="new"
          close={close}
          foot={
            <>
              {!draft.name && !draft.who && !draft.ids.length && <B disabled>模板</B>}
              <B
                primary
                disabled={!draft.name.trim()}
                onClick={() => {
                  U(draft)
                  P('edit')
                  H('')
                  N(`已创建 ${draft.name}`)
                }}
              >
                创建
              </B>
            </>
          }
        >
          <div className="line">
            <div className="avatar">
              <Bot />
              <Pencil />
            </div>
            <input
              className="name"
              placeholder="名称"
              value={draft.name}
              onChange={(e) => W({ ...draft, name: e.target.value })}
            />
          </div>
          <textarea
            aria-label="身份"
            rows="5"
            placeholder="它是谁，负责做什么"
            value={draft.who}
            onChange={(e) => W({ ...draft, who: e.target.value })}
          />
          <div className="pair">
            <label>
              电脑
              <B disabled>
                <Monitor />
                本机
              </B>
            </label>
            <label>
              智能体
              <select
                aria-label="bot 智能体"
                value={draft.agent}
                onChange={(e) => W({ ...draft, agent: e.target.value, ids: [] })}
              >
                <option>Claude</option>
                <option>Codex</option>
              </select>
            </label>
          </div>
          <div className="line delta" style={{ marginTop: 16 }}>
            技能（可选）
            <B className="push" onClick={() => picker(draft, false)}>
              {draft.ids.length ? `已选 ${draft.ids.length} 项` : '选择技能'}
            </B>
          </div>
          <small>{draft.ids.map((i) => data[i].name).join('、')}</small>
        </Modal>
      )}
      {modal === 'pick' && (
        <Modal
          title="选择本机技能"
          close={close}
          foot={
            <>
              <B onClick={close}>取消</B>
              <B
                primary
                onClick={() => {
                  if (editing) {
                    U({ ...bot, ids: picks })
                    N('本机技能已更新')
                  } else {
                    W({ ...draft, ids: picks })
                  }
                  close()
                }}
              >
                确定（{picks.length}）
              </B>
            </>
          }
        >
          <p>仅追加所选技能。{b.agent} 的全局技能仍可用。</p>
          <input
            className="lookup"
            placeholder="搜索全部本机技能"
            value={find}
            onChange={(e) => G(e.target.value)}
          />
          {[true, false].map((first) => {
            let arr = list.filter((x) => fav.includes(x.i) === first && match(x, find))
            if (!arr.length) {
              return null
            }
            return (
              <div key={String(first)}>
                <p>{first ? '已收藏' : '其他本机技能'}</p>
                {arr.map((x) => (
                  <label className="res line" key={x.i}>
                    <Checkbox
                      disabled={!!blocked(x)}
                      checked={picks.includes(x.i)}
                      onCheckedChange={() => K(toggle(picks, x.i))}
                    />
                    {x.name}
                    <small className="push">{blocked(x) || x.from}</small>
                  </label>
                ))}
              </div>
            )
          })}
          {!list.some((x) => match(x, find)) && <p>没有匹配的技能</p>}
        </Modal>
      )}
      {modal === 'about' && (
        <Modal title="评审说明" close={close}>
          <p>
            蓝框是评审批注。所有数据均为示例，刷新即重置。收藏仅影响显示。复制到用户目录可能影响其他会话，不保证技能可运行。
          </p>
          <p>
            基线 09e5ced2c6。技能页直接使用
            SkillsPageHeader、SkillsFilterToolbar、SkillRow。侧栏、设置入口、bot
            表单及详情为局部模拟。未接入宿主，刷新、安装、行菜单等非主线动作未实现。
          </p>
          <p>未对照 Electron 真壳，未读写技能或验证模型加载。若 Orca 补齐能力，优先复用其入口。</p>
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
