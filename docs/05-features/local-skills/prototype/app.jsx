import '@/assets/main.css'
import '@/workbench/workbench-tokens.css'
import './style.css'
import { SkillChooser } from '@/workbench/local-skills/SkillChooser'
import { LocalSkillActions } from '@/workbench/local-skills/LocalSkillActions'
import { useFavorites } from '@/workbench/local-skills/catalog'
import React, { useState as state } from 'react'
import { createRoot } from 'react-dom/client'
import { RailPage, RailPageScroll } from '@/components/rail-page/RailPage'
import { Button } from '@/components/ui/button'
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
  ArrowLeft,
  Pencil,
  Plus,
  Bot,
  Star,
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
  agent = (x) =>
    x.from === net ? 'network' : x.from === cc ? 'claude' : x.from === agents ? 'shared' : 'codex',
  kind = (x) =>
    x.kind === inner
      ? 'bundled'
      : x.kind === '插件'
        ? 'plugin'
        : x.kind === '工作区'
          ? 'repo'
          : 'home'
function App() {
  const [dark, theme] = state(false),
    [key, reset] = state(0)
  return (
    <TooltipProvider>
      <div id="frame">
        <Demo
          key={key}
          reset={() => {
            localStorage.removeItem('monica.localSkillFavorites')
            reset(key + 1)
          }}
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
    [copies, add] = state([]),
    [modal, H] = state(create ? 'new' : ''),
    [detail, I] = state(0),
    [msg, N] = state(''),
    [bot, U] = state({ name: '会议助手', who: '协助整理会议记录', agent: cc, ids: [] }),
    [draft, W] = state({ name: '', who: '', agent: cx, ids: [] }),
    [editing, J] = state(false),
    [stars, setStars] = state(false)
  const sc = React.useRef(null)
  const list = [
    ...data.filter((x) => (proposal || x.from !== net) && (large || x.i < 30)),
    ...copies
  ]
  const fav = useFavorites()
  const path = (x) => {
    const root =
      x.from === agents
        ? '~/.agents/skills'
        : x.from === cc
          ? '~/.claude/skills'
          : `~/${agent(x)}/${x.kind}`
    return `${root}/${x.id}`
  }
  const items = list.map((x) => ({
    id: String(x.i),
    name: x.id,
    description: `${x.name} · ${x.desc}`,
    path: path(x),
    source: agent(x) === 'shared' ? 'agent-skills' : agent(x),
    bundled: x.kind === inner,
    sourceKind: kind(x),
    rootPath: path(x).slice(0, -x.id.length)
  }))
  window.api = {
    localSkills: {
      list: async () => items,
      copy: async (id, target) => {
        const item = list.find((x) => String(x.i) === id)
        const from = target === 'codex' ? agents : cc
        if (list.some((x) => x.from === from && x.id === item.id)) {
          throw new Error('同名技能已存在')
        }
        add((prev) => [...prev, { ...item, from, kind: '主目录', i: data.length + prev.length }])
      }
    }
  }

  const match = (x, s) =>
    [x.name, x.id, x.desc, x.from].join(' ').toLowerCase().includes(s.trim().toLowerCase())

  const rows = list.filter(
    (x) =>
      (tab === 'all' || kind(x) === tab) &&
      (src === 'all' || src === agent(x)) &&
      match(x, q) &&
      (!stars || fav.has(path(x)))
  )

  const current = list.find((x) => x.i === detail) || data[detail]
  const star = (x) => (
    <B
      ghost
      aria-label={(fav.has(path(x)) ? '移出收藏' : '加入收藏') + x.name}
      title={fav.has(path(x)) ? '移出收藏，保留原文件' : '加入收藏'}
      onClick={() => fav.toggle(path(x))}
    >
      <Star
        style={{ color: fav.has(path(x)) ? 'var(--primary)' : undefined }}
        fill={fav.has(path(x)) ? 'currentColor' : 'none'}
      />
    </B>
  )
  const b = editing ? bot : draft
  const close = () => H(modal === 'pick' && !editing ? 'new' : '')
  const opts = [...new Set(list.map(agent))].map((id) => ({
    id,
    label: { shared: '共享 (.agents)', network: net, claude: cc, codex: cx }[id],
    count: list.filter((x) => agent(x) === id).length
  }))
  const entries = [...new Set(items.map((x) => x.rootPath))].map((root) => {
    const item = items.find((x) => x.rootPath === root)
    const owner = agent(list.find((x) => String(x.i) === item.id))
    return {
      source: {
        id: root,
        path: root,
        label: opts.find((o) => o.id === owner).label,
        owner: owner === 'shared' ? null : owner,
        networkSkill: owner === 'network'
      },
      skillCount: items.filter((x) => x.rootPath === root).length,
      status: 'scanned'
    }
  })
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
            　/　交互原型 · 演示数据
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
            <b>本次拟加</b>　{isBot ? '为此 bot 选择本机技能' : '网络智能体、来源分组、收藏与复制'}
          </span>
          {!isBot && (
            <B
              onClick={() => {
                F('all')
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
            <button aria-label="设置" onClick={() => P(proposal ? 'list' : 'settings')}>
              <Settings />
            </button>
          </aside>
        )}
        {page === 'list' ? (
          <RailPage as="main">
            <SkillsPageHeader
              localAction={proposal && <LocalSkillActions agent={src} refresh={noop} />}
              skillCount={list.length}
              sourceAgents={proposal ? opts : undefined}
              sourceEntries={[
                ...entries,
                {
                  source: { id: 'empty', label: 'Claude', path: '~/empty/skills' },
                  skillCount: 0,
                  status: 'missing'
                }
              ]}
              scannedSourceCount={entries.length}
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
                        skillFilePath: `${path(x)}/SKILL.md`,
                        name: x.name,
                        description: x.desc,
                        networkSkill: x.from === net,
                        providers:
                          x.from === net ? [] : [x.from === agents ? 'agent-skills' : agent(x)],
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
                    {proposal && <div className="star">{star(x)}</div>}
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
                  打开技能
                </B>
              ) : (
                <div className="card">
                  <div>
                    {bot.name} 自己的技能<small>还没有自己的技能</small>
                  </div>
                  <div className="delta">
                    <div className="line">
                      本机技能
                      <B
                        ghost
                        className="push"
                        onClick={() => {
                          J(true)
                          H('pick')
                        }}
                      >
                        <Plus />
                        {bot.ids.length ? `已选 ${bot.ids.length} 项 · 编辑` : '选择本机技能'}
                      </B>
                    </div>
                    <small>保存后，已有会话会在下一轮收到变更。</small>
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
                onChange={(e) => W({ ...draft, agent: e.target.value })}
              >
                <option>Claude</option>
                <option>Codex</option>
              </select>
            </label>
          </div>
          <div className="line delta" style={{ marginTop: 16 }}>
            技能（可选）
            <B
              className="push"
              onClick={() => {
                J(false)
                H('pick')
              }}
            >
              {draft.ids.length ? `已选 ${draft.ids.length} 项` : '选择本机技能'}
            </B>
          </div>
          <small>{draft.ids.map((i) => data[i].name).join('、')}</small>
        </Modal>
      )}
      {modal === 'pick' && (
        <SkillChooser
          close={close}
          bot={{
            provider: b.agent.toLowerCase(),
            value: b.ids,
            onChange: (ids) => {
              if (editing) {
                U({ ...bot, ids })
                N('本机技能已更新')
              } else {
                W({ ...draft, ids })
              }
            }
          }}
        />
      )}
      {modal === 'about' && (
        <Modal title="评审说明" close={close}>
          <p>
            蓝框是评审批注。所有数据均为示例，刷新即重置。收藏仅影响显示。复制到用户目录可能影响其他会话，不保证技能可运行。
          </p>
          <p>
            本分支源码。技能页与选择器直接使用
            SkillsPageHeader、SkillsFilterToolbar、SkillRow、SkillChooser。侧栏、设置入口、bot
            表单及详情为局部模拟。未接入宿主，刷新、安装、行菜单等非主线动作未实现。
          </p>
          <p>未对照 Electron 真壳，未读写技能或验证模型加载。若 Orca 补齐能力，优先复用其入口。</p>
        </Modal>
      )}
    </>
  )
}
localStorage.setItem('monica.localSkillFavorites', '[]')
createRoot(document.getElementById('root')).render(<App />)
