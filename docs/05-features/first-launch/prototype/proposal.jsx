import { useState, useLayoutEffect } from 'react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { Button } from '@/components/ui/button'
import {
  FolderGit2,
  Folders,
  FolderOpen,
  GitBranch,
  History,
  Check,
  ChevronRight,
  Download,
  KeyRound,
  Settings2,
  Search,
  LoaderCircle,
  ArrowRight,
  TriangleAlert
} from 'lucide-react'
import './proposal.css'
const params = new URLSearchParams(location.search)
const start = Number(params.get('step'))
const seeded = start === 8
const installed = params.has('installed') || seeded
const repos = ['monica-web', 'design-system', 'gateway', 'notes-app']
const root = 'D:/Projects/'
const sessions = [
  { title: '修复登录页的键盘焦点', branch: 'fix/login-focus', time: '12 分钟前' },
  { title: '整理导航栏组件', branch: 'feat/navigation', time: '昨天' },
  { title: '补全深色主题的对比度测试', branch: 'test/dark-mode', time: '周一', missing: true }
]
const extra = [
  { id: 'projects', label: '添加项目' },
  { id: 'workspace', label: '工作区' }
]
export function useProposal(base, finish) {
  const i = base.stepIndex
  const [first, setFirst] = useState(true)
  if (first) {
    setFirst(false)
    if ([2, 7, 8].includes(start)) {
      base.jumpToStep(start - 1)
    }
    if (seeded) {
      base.setSelectedAgent('claude')
    }
  }
  const [data, set] = useState({
    stage: installed ? 'login' : 'install',
    catalog: installed,
    failed: false,
    model: 'Auto',
    projects: seeded ? repos.slice(0, 3) : [],
    project: seeded ? repos[0] : '',
    mode: params.has('history') ? 'history' : 'create',
    name: '',
    branch: 'main',
    query: '',
    session: null,
    checked: []
  })
  const patch = (changes) => set((old) => ({ ...old, ...changes }))
  const {
    projects,
    project,
    mode,
    name,
    query,
    session,
    stage,
    catalog,
    picker,
    scan,
    busy,
    checked
  } = data
  const progressSteps = [...base.progressSteps, ...extra.map((step, k) => ({ step, index: 6 + k }))]
  const currentStep = i === 1 && !catalog ? { id: 'setup' } : progressSteps[i].step
  const copy = {
    setup: {
      title: '设置 Claude Code',
      subtitle: '在本机安装 Claude Code，再用建木账户接入模型。也可以跳过，稍后在设置中接入。'
    },
    projects: {
      title: '添加项目',
      subtitle: '选择一个 Git 仓库，或将一个目录添加为项目群组。项目会显示在项目墙上。'
    },
    workspace: {
      title: '打开工作区',
      subtitle: '在独立的工作树中开始新任务，或从最近的代理会话继续。'
    }
  }[currentStep.id]
  const ready = (stage === 'ready' || installed) && base.selectedAgent === 'claude'
  const history =
    project === repos[0]
      ? sessions
      : project === repos[1]
        ? [{ title: '统一按钮的圆角', branch: 'fix/buttons', time: '昨天' }]
        : []
  const results = history.filter((x) =>
    `${x.title} ${x.branch}`.toLowerCase().includes(query.trim().toLowerCase())
  )
  const invalid = !name
    ? '请输入工作树名称'
    : !/^[a-zA-Z0-9_-]+$/.test(name)
      ? '仅支持字母、数字、短横线和下划线'
      : ['main', 'develop', 'release', 'login-focus', 'navigation'].includes(name.toLowerCase())
        ? '名称已被占用，请换一个名称'
        : ''
  const path = `D:/Worktrees/${project}/`
  const create = mode === 'create'
  const primary =
    busy ||
    (i === 1 && !ready
      ? '暂时跳过'
      : i === 6
        ? scan
          ? '添加群组'
          : projects.length
            ? '进入工作区'
            : '选择项目'
        : i === 7
          ? !project
            ? '去添加项目'
            : create
              ? ready
                ? '创建并启动 Claude'
                : '创建工作树'
              : !session
                ? '选择会话'
                : !ready
                  ? '设置 Claude Code'
                  : session.missing
                    ? data.confirm
                      ? '确认重建并打开'
                      : '重建工作树…'
                    : '恢复会话'
          : undefined)
  const hidePrimary =
    (i === 6 && (!!picker || (!!scan && (!checked.length || !data.dir.trim())))) ||
    (i === 1 && !catalog && ['auth', 'preview'].includes(stage))
  useLayoutEffect(() => {
    document.querySelector('.proposal .warn')?.scrollIntoView({ block: 'nearest' })
  }, [data.error, session, data.confirm, i])
  const jumpToStep = (n) => {
    if (!busy) {
      base.jumpToStep(n)
    }
  }
  function delay(label, done) {
    patch({ busy: label })
    setTimeout(() => {
      patch({ busy: null })
      done()
    }, 900)
  }
  function add(list) {
    const fresh = list.filter((x) => !projects.includes(x))
    patch({
      picker: null,
      scan: null,
      checked: [],
      projects: [...projects, ...fresh],
      project: fresh[0] || project,
      group: scan ? { name: data.dir.trim(), members: list } : data.group,
      session: null,
      query: '',
      error: ''
    })
  }
  function next() {
    if (busy || hidePrimary) {
      return
    }
    if (i === 6) {
      if (scan) {
        return checked.length
          ? add(checked)
          : patch({ error: '请至少选择一个新项目，或返回重选目录。' })
      }
      if (!projects.length) {
        return patch({ picker: 'single' })
      }
    }
    if (i !== 7) {
      return jumpToStep(i + 1)
    }
    if (!project) {
      return jumpToStep(6)
    }
    if (create && invalid) {
      return patch({ error: invalid })
    }
    if (!create) {
      if (!session) {
        return patch({ error: '请先选择一条会话。' })
      }
      if (!ready) {
        return jumpToStep(1)
      }
      if (session.missing && !data.confirm) {
        return patch({ confirm: true })
      }
    }
    const tree = create ? name : session.branch.split('/').pop()
    delay(create ? '正在创建工作树…' : session.missing ? '正在重建工作树…' : '正在恢复会话…', () =>
      finish(
        <div className="proposal done">
          <div className="line">
            <FolderGit2 />
            {project}
            <ChevronRight />
            <GitBranch />
            {create ? name : session.branch}
          </div>
          <h1>
            {create ? '已创建工作树' : session.missing ? '已重建工作树并打开会话' : '已恢复会话'}
          </h1>
          <p>{path + tree}</p>
          {ready && (
            <div className="line box">
              <AgentIcon agent="claude" size={24} />
              <div>
                Claude Code · {base.agentSurface === 'chat' ? '聊天' : '终端'}
                <p>{create ? '新会话已打开，可以输入第一条任务。' : session.title}</p>
              </div>
            </div>
          )}
        </div>
      )
    )
  }
  return {
    ...base,
    ...data,
    progressSteps,
    currentStep,
    copy,
    primary,
    hidePrimary,
    ready,
    history,
    results,
    path,
    patch,
    add,
    delay,
    next,
    jumpToStep,
    back: () => jumpToStep(i - 1),
    canNavigate: () => !busy,
    busyLabel: busy,
    chatDetected: stage === 'install' ? [] : ['claude'],
    detectedSet: new Set(stage === 'install' ? [] : ['claude'])
  }
}
function Action({ main, ...props }) {
  return <Button variant={main ? 'default' : 'outline'} size="sm" {...props} />
}
function Row({ icon, title, detail, children, done }) {
  return (
    <div className="line row">
      <span className="badgeIcon">{done ? <Check /> : icon}</span>
      <div className="grow">
        {title}
        <p>{detail}</p>
      </div>
      {children}
    </div>
  )
}
function Setup({ f }) {
  const { patch, stage, delay, busy, failed, model } = f
  const download = () =>
    delay('正在安装…', () => {
      if (params.has('fail') && !failed) {
        return patch({ failed: true })
      }
      f.setSelectedAgent('claude')
      patch({ stage: 'login', failed: false })
    })
  const login = () =>
    delay('正在检查账户…', () =>
      patch({ stage: params.has('key') && !f.rechecked ? 'nokey' : 'model', rechecked: true })
    )
  const complete = stage === 'ready'
  const signed = ['model', 'preview', 'ready', 'nokey'].includes(stage)
  return (
    <div className="proposal">
      <div className="box">
        {stage !== 'preview' && (
          <>
            <Row
              icon={<AgentIcon agent="claude" size={24} />}
              title="Claude Code"
              detail={
                stage !== 'install'
                  ? '已安装 · Windows 本机'
                  : failed
                    ? '下载失败，请检查网络后重试。'
                    : '从 Claude 官方站点下载安装到本机。'
              }
            >
              {stage === 'install' ? (
                <Action main disabled={!!busy} onClick={download}>
                  {busy ? <LoaderCircle className="animate-spin" /> : <Download />}
                  {busy ? '下载安装中…' : failed ? '重试安装' : '下载并安装'}
                </Action>
              ) : (
                <span className="line small">
                  <Check />
                  已安装
                </span>
              )}
            </Row>
            <Row
              icon={<KeyRound />}
              done={signed && stage !== 'nokey'}
              title="登录建木"
              detail={
                stage === 'nokey'
                  ? '林晓 · 当前账户未分配密钥，请在建木确认权限后重试。'
                  : signed
                    ? '林晓 · 已取得 AI PDU Coding 个人密钥'
                    : '使用建木官方登录页授权，无需手动复制密钥。'
              }
            >
              {stage === 'auth' ? (
                <>
                  <Action onClick={() => patch({ stage: 'login' })}>取消</Action>
                  <Action main disabled={!!busy} onClick={login}>
                    模拟登录成功
                  </Action>
                </>
              ) : !signed || stage === 'nokey' ? (
                <Action
                  main={stage === 'login'}
                  disabled={stage === 'install' || !!busy}
                  onClick={() => (stage === 'nokey' ? login() : patch({ stage: 'auth' }))}
                >
                  {stage === 'nokey' ? '重新检查' : '登录建木'}
                </Action>
              ) : null}
            </Row>
            <Row
              icon={<Settings2 />}
              done={complete}
              title={complete ? '模型已接入' : '接入模型'}
              detail={
                complete
                  ? `AI PDU Coding · ${model} · 配置已读回，模型测试通过。`
                  : '确认后更新本机 Claude 配置，新会话生效。'
              }
            >
              {stage === 'model' ? (
                <>
                  <select
                    aria-label="默认模型"
                    value={model}
                    onChange={(e) => patch({ model: e.target.value })}
                  >
                    <option>Auto</option>
                    <option>DeepSeek-V3.2</option>
                  </select>
                  <Action main onClick={() => patch({ stage: 'preview' })}>
                    预览配置
                  </Action>
                </>
              ) : !complete && stage !== 'preview' ? (
                <Action disabled>预览配置</Action>
              ) : null}
            </Row>
          </>
        )}
        {stage === 'preview' && (
          <div className="preview">
            <strong>~/.claude/settings.json</strong>
            <pre>
              {`${
                installed ? '− ANTHROPIC_MODEL: 旧模型\n' : ''
              }+ ANTHROPIC_BASE_URL: https://api.maas.gts.huawei.com/internal\n+ ANTHROPIC_AUTH_TOKEN: ••••••••\n+ ANTHROPIC_MODEL: ${
                model
              }\n+ HAIKU / SONNET / OPUS / FABLE → ${model}`}
            </pre>
            <div className="line end">
              <Action disabled={!!busy} onClick={() => patch({ stage: 'model' })}>
                取消
              </Action>
              <Action
                main
                disabled={!!busy}
                onClick={() =>
                  delay('正在应用并测试…', () => {
                    f.setSelectedAgent('claude')
                    patch({ stage: 'ready' })
                  })
                }
              >
                确认接入
              </Action>
            </div>
          </div>
        )}
      </div>
      <div className="line spread">
        <Action disabled={!!busy} onClick={() => patch({ catalog: true })}>
          选择其他代理或调整权限
          <ChevronRight />
        </Action>
        {stage === 'login' && installed && <p>已有 Claude 配置？直接继续即可保留。</p>}
      </div>
    </div>
  )
}
function Choice({ icon, title, detail, active, onClick }) {
  return (
    <button className="box line choice" aria-pressed={active} onClick={onClick}>
      {icon}
      <div className="grow">
        {title}
        <p>{detail}</p>
      </div>
      {active === undefined ? <ChevronRight /> : <span className="radio" />}
    </button>
  )
}
function Projects({ f }) {
  const { projects, picker, scan, patch, add, delay, busy } = f
  const batch = picker === 'batch'

  const cancel = () => patch({ picker: null, scan: null, checked: [], error: '' })
  function choose(x) {
    if (!batch) {
      return projects.includes(x)
        ? patch({ error: `${x} 已在项目墙中，请选择其他仓库。` })
        : add([x])
    }
    const found = x === 'Projects' ? repos.slice(0, 3) : []
    delay('正在扫描…', () =>
      patch({
        picker: null,
        scan: found,
        dir: x,
        checked: found,
        error: ''
      })
    )
  }
  if (picker) {
    return (
      <>
        <div className="line spread">
          <strong>{batch ? '选择要扫描的目录' : '选择一个 Git 仓库'}</strong>
          <Action disabled={!!busy} onClick={cancel}>
            取消
          </Action>
        </div>
        <div className="box">
          <p className="location">{batch ? 'D:/' : root}</p>
          {(batch ? ['Projects', 'Documents'] : repos).map((x) => (
            <button className="line item" key={x} disabled={!!busy} onClick={() => choose(x)}>
              {batch ? <FolderOpen /> : <FolderGit2 />}
              {x}
              <p className="grow">{projects.includes(x) ? '已添加' : ''}</p>
              <ChevronRight />
            </button>
          ))}
        </div>
      </>
    )
  }
  if (scan) {
    return (
      <>
        <div className="line spread">
          <strong>D:/Projects　·　发现 {scan.length} 个仓库</strong>
          <Action onClick={cancel}>返回重选</Action>
        </div>
        {scan.length ? (
          <div className="box">
            <label className="line item">
              群组名称
              <input value={f.dir} onChange={(e) => patch({ dir: e.target.value })} />
            </label>
            <p>已添加的仓库也会移入此群组。文件位置不变。</p>
            {scan.map((x) => (
              <div className="line item" key={x}>
                <FolderGit2 />
                {x}
                <p>{projects.includes(x) ? '移入群组' : root + x}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">
            <FolderOpen />
            未找到 Git 仓库，请换一个目录。
          </div>
        )}
      </>
    )
  }
  return (
    <>
      <div className="pairs">
        <Choice
          icon={<FolderGit2 />}
          title="添加单个项目"
          detail="选择已有的本地 Git 仓库"
          onClick={() => patch({ picker: 'single', error: '' })}
        />
        <Choice
          icon={<Folders />}
          title="按目录添加群组"
          detail="将目录下的仓库归入同一群组"
          onClick={() => patch({ picker: 'batch', error: '' })}
        />
      </div>
      {projects.length ? (
        <>
          <div className="line spread">
            <strong>已添加的项目（{projects.length}）</strong>
            <p>选择下一步要打开的项目</p>
          </div>
          <div className="box">
            {f.group && (
              <strong className="line item">
                <Folders />
                {f.group.name} · {f.group.members.length} 个项目
              </strong>
            )}
            {projects.map((x) => (
              <button
                key={x}
                className="line item"
                aria-pressed={f.project === x}
                onClick={() => patch({ project: x, session: null, query: '', confirm: false })}
              >
                <FolderGit2 />
                {x}
                <p className="grow">
                  {f.group?.members.includes(x) ? `${f.group.name} / ${x}` : root + x}
                </p>
                {f.project === x && <Check />}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="empty">
          <Folders />
          还没有项目<p>只添加到项目墙，本地文件会留在原处。</p>
        </div>
      )}
    </>
  )
}
function Workspace({ f }) {
  const { project, projects, mode, patch, name, branch, results, query, session, confirm } = f
  if (!project) {
    return (
      <div className="empty">
        <FolderGit2 />
        还没有可打开的项目<p>先添加一个本地仓库，再回到这里。</p>
      </div>
    )
  }
  const change = (changes) =>
    patch({ session: null, confirm: false, error: '', query: '', ...changes })
  return (
    <>
      <div className="line">
        <FolderGit2 />
        <strong>项目</strong>
        <select
          aria-label="项目"
          value={project}
          onChange={(e) => change({ project: e.target.value })}
        >
          {projects.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <p>{root + project}</p>
      </div>
      <div className="pairs">
        <Choice
          icon={<GitBranch />}
          active={mode === 'create'}
          title="新建工作树"
          detail="从已有分支开始一项新任务"
          onClick={() => change({ mode: 'create' })}
        />
        <Choice
          icon={<History />}
          active={mode === 'history'}
          title="继续历史会话"
          detail="打开会话和它关联的工作树"
          onClick={() => change({ mode: 'history' })}
        />
      </div>
      {mode === 'create' ? (
        <div className="box form">
          <div className="line">
            <label className="grow">
              工作树名称
              <input
                placeholder="例如 fix-login"
                value={name}
                onChange={(e) => patch({ name: e.target.value, error: '' })}
              />
            </label>
            <label>
              基础分支
              <select value={branch} onChange={(e) => patch({ branch: e.target.value })}>
                <option>main</option>
                <option>develop</option>
                <option>release</option>
              </select>
            </label>
          </div>
          <p className="line">
            <GitBranch />
            {branch}
            <ArrowRight />
            {name || '新分支'}
            <span>·</span>
            {f.path + (name || '工作树名称')}
          </p>
          <div className="line small">
            {f.ready ? (
              <>
                <AgentIcon agent="claude" size={18} />
                创建后打开 Claude Code {f.agentSurface === 'chat' ? '聊天' : '终端'}会话
              </>
            ) : (
              <>
                创建后可在工作区设置代理。<Action onClick={() => f.jumpToStep(1)}>设置代理</Action>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          <label className="line search">
            <Search />
            <input
              aria-label="搜索会话"
              placeholder="搜索会话标题或分支"
              value={query}
              onChange={(e) => change({ query: e.target.value })}
            />
          </label>
          {results.length ? (
            <div className="box">
              {results.map((s) => (
                <button
                  className="line item"
                  key={s.branch}
                  aria-pressed={session?.branch === s.branch}
                  onClick={() => patch({ session: s, error: '', confirm: false })}
                >
                  <AgentIcon agent="claude" size={21} />
                  <div className="grow">
                    {s.title}
                    <p>Claude Code　·　{s.branch}</p>
                  </div>
                  {s.missing && <span className="small">工作树缺失</span>}
                  <p>{s.time}</p>
                  <span className="radio" />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty">
              {query ? '没有匹配的会话' : '这个项目还没有历史会话'}
              <Action onClick={() => change(query ? {} : { mode: 'create' })}>
                {query ? '清空搜索' : '新建工作树'}
              </Action>
            </div>
          )}
          {session?.missing && (
            <div className="line warn">
              <TriangleAlert />
              <div className="grow">
                {confirm
                  ? `确认从 ${session.branch} 重建到 ${f.path}dark-mode？`
                  : '工作树已删除，原分支仍在。'}
                <p>可以重新打开会话，未提交的本地修改无法恢复。</p>
              </div>
              {confirm && <Action onClick={() => patch({ confirm: false })}>取消</Action>}
            </div>
          )}
        </>
      )}
    </>
  )
}
export function Proposal({ flow: f }) {
  const id = f.currentStep.id
  if (id === 'agent') {
    return (
      <div className="proposal line spread intro">
        <p>{f.stage === 'ready' ? 'Claude Code 已接入建木模型' : '需要配置 Claude Code？'}</p>
        <Action onClick={() => f.patch({ catalog: false })}>
          {f.stage === 'install' ? '安装 Claude Code' : '查看建木接入'}
          <ChevronRight />
        </Action>
      </div>
    )
  }
  if (id === 'setup') {
    return <Setup key={f.stage === 'preview' ? 'preview' : 'setup'} f={f} />
  }
  if (!['projects', 'workspace'].includes(id)) {
    return null
  }
  return (
    <fieldset disabled={!!f.busy} className="proposal">
      {id === 'projects' ? <Projects f={f} /> : <Workspace f={f} />}
      {f.error && (
        <p role="alert" className="warn">
          {f.error}
        </p>
      )}
    </fieldset>
  )
}
