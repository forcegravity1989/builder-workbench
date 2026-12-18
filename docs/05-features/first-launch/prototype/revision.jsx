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
  LoaderCircle
} from 'lucide-react'
import './proposal.css'
import './revision.css'
import { YoloPermissionsControl } from '@/components/onboarding/YoloPermissionsControl'
import { Users, Monitor, Plus, ChevronDown, Layers, Folder } from 'lucide-react'
const params = new URLSearchParams(location.search)
const start = Number(params.get('step'))
const seeded = start === 9
const installed = params.has('installed') || seeded
const repos = ['monica-web', 'design-system', 'gateway']
const root = 'D:/Projects/'
const sessions = [
  { title: '修复登录页的键盘焦点', branch: 'fix/login-focus', time: '12 分钟前' },
  { title: '整理导航栏组件', branch: 'feat/navigation', time: '昨天' },
  { title: '补全深色主题的对比度测试', branch: 'test/dark-mode', time: '周一', missing: true }
]
const extra = [
  { id: 'team', label: '连接团队' },
  { id: 'projects', label: '添加项目' },
  { id: 'workspace', label: '工作区' }
]
export function useProposal(base, finish) {
  const i = base.stepIndex
  const [first, setFirst] = useState(true)
  if (first) {
    setFirst(false)
    if ([2, 7, 8, 9].includes(start)) {
      base.jumpToStep(start - 1)
    }
    if (seeded) {
      base.setSelectedAgent('claude')
    }
  }
  const [data, set] = useState({
    stage: seeded ? 'ready' : installed ? 'login' : 'install',
    group: seeded ? { name: 'Projects', members: repos } : null,
    codex: installed,
    teamSearch: '',
    offline: params.has('offline'),
    failed: false,
    model: 'Auto',
    projects: seeded ? repos.slice(0, 3) : [],
    project: seeded ? repos[0] : '',
    mode: 'create',
    name: '',
    branch: 'main',
    query: '',
    session: null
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

    picker,
    scan,
    busy
  } = data
  const progressSteps = [...base.progressSteps, ...extra.map((step, k) => ({ step, index: 6 + k }))]
  const currentStep = i === 1 ? { id: 'setup' } : progressSteps[i].step
  const copy = {
    setup: {
      title: '设置代理',
      subtitle: '选择默认代理。首次使用 Claude Code，可在这里安装并通过建木接入模型。'
    },
    team: {
      title: '连接团队',
      subtitle: '绑定一个 WeLink 群，查看团队成员和已登记的主机。个人使用可以跳过。'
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
  const ready = stage === 'ready' && base.selectedAgent === 'claude'
  const history = params.has('empty')
    ? []
    : project === repos[0]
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
    (i === 1
      ? ready || base.selectedAgent === 'codex' || base.selectedAgent === 'gemini'
        ? '继续'
        : '暂时跳过'
      : i === 5
        ? '继续'
        : i === 6
          ? data.team
            ? '继续'
            : '暂时跳过'
          : i === 7
            ? scan
              ? '添加群组'
              : project
                ? '进入工作区'
                : '选择单个仓库'
            : i === 8
              ? !project
                ? '去添加项目'
                : mode === 'main'
                  ? '打开主工作树'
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
    (i === 7 &&
      ((!project && !scan) || !!picker || (!!scan && (!scan.length || !data.dir.trim())))) ||
    (i === 1 && ['auth', 'preview'].includes(stage))
  useLayoutEffect(() => {
    document
      .querySelector('.proposal .warn, .proposal .preview')
      ?.scrollIntoView({ block: 'nearest' })
  }, [data.error, session, data.confirm, i, stage])
  const jumpToStep = (n) => {
    if (!busy) {
      patch({ error: '' })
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

      projects: [...projects, ...fresh],
      project: fresh[0] || project,
      collapsed: false,
      mode: 'create',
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
    if (i === 1 && data.resume && ready) {
      patch({ resume: false })
      return jumpToStep(8)
    }
    if (i === 7) {
      if (scan) {
        return add(scan)
      }
      if (!projects.length) {
        return patch({ picker: 'single' })
      }
    }
    if (i !== 8) {
      return jumpToStep(i + 1)
    }
    if (!project) {
      return jumpToStep(7)
    }
    if (mode === 'main') {
      return finish(`已打开 ${project} · main`)
    }
    if (create && invalid) {
      return patch({ error: invalid })
    }
    if (!create) {
      if (!session) {
        return patch({ error: '请先选择一条会话。' })
      }
      if (!ready) {
        patch({ resume: true })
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
  const signed = !f.existing && ['model', 'preview', 'ready', 'nokey'].includes(stage)
  return (
    <div className="proposal">
      <div className="box">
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
          ) : installed && stage === 'login' ? (
            <Action
              onClick={() =>
                delay('正在测试…', () => {
                  f.setSelectedAgent('claude')
                  patch({ stage: 'ready', existing: true })
                })
              }
            >
              测试已有配置
            </Action>
          ) : complete ? (
            <Action onClick={() => f.setSelectedAgent('claude')}>
              {f.selectedAgent === 'claude' ? '✓ 默认代理' : '设为默认'}
            </Action>
          ) : null}
        </Row>
        <Row
          icon={<KeyRound />}
          done={signed && stage !== 'nokey'}
          title="登录建木"
          detail={
            f.existing
              ? '已保留本机配置，无需登录。'
              : stage === 'nokey'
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
          ) : !complete && (!signed || stage === 'nokey') ? (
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
              ? f.existing
                ? '已有配置测试通过。'
                : `AI PDU Coding · ${model} · 配置已读回，模型测试通过。`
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
      <div className="box">
        {(f.agentSurface === 'chat' ? ['codex'] : ['codex', 'gemini']).map((id) => (
          <Row
            key={id}
            icon={<AgentIcon agent={id} size={23} />}
            title={id === 'codex' ? 'Codex' : 'Gemini CLI'}
            detail={f[id] ? '已安装 · Windows 本机' : '未安装'}
          >
            <Action
              onClick={() =>
                f[id]
                  ? f.setSelectedAgent(id)
                  : delay('正在安装…', () => {
                      patch({ [id]: true })
                      f.setSelectedAgent(id)
                    })
              }
            >
              {!f[id] ? '安装并使用' : f.selectedAgent === id ? '✓ 默认代理' : '设为默认'}
            </Action>
          </Row>
        ))}
      </div>
      <YoloPermissionsControl
        yoloPermissions={f.yoloPermissions}
        onYoloPermissionsChange={f.setYoloPermissions}
      />
    </div>
  )
}
function Team({ f }) {
  const groups = ['Monica 产品研发', 'Monica 设计协作', '平台工程组'].filter((x) =>
    x.toLowerCase().includes(f.teamSearch.trim().toLowerCase())
  )
  return (
    <>
      <div className="box">
        <Row
          title={f.team || 'WeLink 群'}
          icon={<Users />}
          detail={
            f.team ? '已绑定 · 3 位成员 · 2 台主机' : '搜索你所在的群，选择一个作为当前团队。'
          }
        >
          {f.team && <Action onClick={() => f.patch({ team: null })}>更换团队</Action>}
        </Row>
        {f.team ? (
          ['林晓（我）', '陈雨', '李明'].map((name, i) => (
            <div key={name} className="item line">
              <span className="avatar">{name[0]}</span>
              <strong className="grow">{name}</strong>
              <Monitor />
              {['DESKTOP-LIN', 'dev-linux-02', '暂无主机'][i]}
            </div>
          ))
        ) : f.offline ? (
          <div className="warn line spread">
            无法读取 WeLink 群，请检查网络或登录状态。
            <Action onClick={() => f.patch({ offline: false })}>重新加载</Action>
          </div>
        ) : (
          <>
            <label className="search line">
              <Search />
              <input
                placeholder="搜索 WeLink 群名称"
                value={f.teamSearch}
                onChange={(e) => f.patch({ teamSearch: e.target.value })}
              />
            </label>
            {groups.map((x) => (
              <div className="line item" key={x}>
                <Users />
                <span className="grow">{x}</span>
                <Action onClick={() => f.delay('正在绑定…', () => f.patch({ team: x }))}>
                  绑定团队
                </Action>
              </div>
            ))}
            {!groups.length && <p className="empty">没有匹配的群，请换个关键词。</p>}
          </>
        )}
      </div>
      <p>绑定只关联团队信息。连接主机需另行授权，建木模型配置保持不变。</p>
    </>
  )
}
function Projects({ f }) {
  const { projects, picker, scan, patch, add, delay, busy } = f
  const batch = picker === 'batch'

  const cancel = () => patch({ picker: null, scan: null, error: '' })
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
        sourceDir: x,

        error: ''
      })
    )
  }
  if (picker) {
    return (
      <>
        <div className="line spread">
          <strong>{batch ? '选择父目录，创建一个群组' : '选择一个 Git 仓库'}</strong>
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
              <p className="grow">
                {batch
                  ? x === 'Projects'
                    ? '包含 3 个 Git 仓库'
                    : '无 Git 仓库'
                  : projects.includes(x)
                    ? '已添加'
                    : 'Git 仓库'}
              </p>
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
          <strong>
            D:/{f.sourceDir}　·　发现 {scan.length} 个仓库
          </strong>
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
        {['single', 'batch'].map((kind, i) => (
          <button
            key={kind}
            className="box pick"
            onClick={() => patch({ picker: kind, error: '' })}
          >
            <div className="line">
              {i ? <Folders /> : <FolderGit2 />}
              <strong className="grow">{i ? '按目录添加群组' : '添加单个项目'}</strong>
              <ChevronRight />
            </div>
            <p>
              {i ? '选择父目录，里面的仓库归入同一群组。' : '选择一个 Git 仓库，独立显示在项目墙。'}
            </p>
            <div className="sample">
              <div className="line">
                <FolderOpen />
                {i ? 'D:/Projects' : 'D:/Projects/monica-web'}
              </div>
              <div className="line mini">
                {i ? <Layers /> : <FolderGit2 />}
                {i ? 'Projects' : 'monica-web'}
                <span className="small">{i ? '3 个项目' : 'main'}</span>
              </div>
              {i === 1 && <small>monica-web　design-system　gateway</small>}
            </div>
          </button>
        ))}
      </div>
      <div className="line spread">
        <strong>项目墙</strong>
        <p>{projects.length ? '选择一个项目进入工作区' : '尚未添加项目'}</p>
      </div>
      {projects.length ? (
        <div className="wall box">
          {f.group && (
            <button className="line item" onClick={() => patch({ collapsed: !f.collapsed })}>
              {f.collapsed ? <ChevronRight /> : <ChevronDown />}
              <Layers />
              <strong>{f.group.name}</strong>
              <p>{projects.length} 个项目</p>
            </button>
          )}
          {!f.collapsed && (
            <div className="cards">
              {projects.map((x) => (
                <button
                  key={x}
                  className="box repo"
                  aria-pressed={x === f.project}
                  onClick={() => patch({ project: x, session: null, query: '', mode: 'create' })}
                >
                  <div className="line">
                    <FolderGit2 />
                    <strong className="grow">{x}</strong>
                    {x === f.project && <Check />}
                  </div>
                  <p>{root + x}</p>
                  <div className="line small">
                    <GitBranch />
                    main
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="wall empty box">
          <Folder />
          添加后，项目卡片会出现在这里。
        </div>
      )}
    </>
  )
}
function Workspace({ f }) {
  const { patch, project, mode, session } = f
  const switchMode = (mode) => patch({ mode, session: null, error: '', confirm: false })
  if (!project) {
    return (
      <div className="empty">
        <FolderOpen />
        请先添加项目，再打开工作区。
      </div>
    )
  }
  return (
    <div className="desk box">
      <div className="bar line">
        <Layers />
        工作区
        <ChevronRight />
        {f.group && (
          <>
            {f.group.name}
            <ChevronRight />
          </>
        )}
        {project}
      </div>
      <nav>
        <strong>项目与工作树</strong>
        {f.projects.map((x) => (
          <div key={x}>
            <button
              className="line"
              aria-pressed={project === x}
              onClick={() => {
                switchMode('create')
                patch({ project: x, query: '', name: '' })
              }}
            >
              {x === project ? <ChevronDown /> : <ChevronRight />}
              {x}
            </button>
            {x === project && (
              <>
                <button
                  className="line indent"
                  aria-pressed={mode === 'main'}
                  onClick={() => switchMode('main')}
                >
                  <GitBranch />
                  main
                </button>
                <button
                  className="line indent"
                  aria-pressed={mode === 'create'}
                  onClick={() => switchMode('create')}
                >
                  <Plus />
                  新建工作树
                </button>
              </>
            )}
          </div>
        ))}
      </nav>
      <div className="form">
        {mode === 'create' ? (
          <>
            <strong>新建工作树</strong>
            <p>从现有分支创建独立的工作目录，和主工作树互不影响。</p>
            <label>
              基础分支
              <select value={f.branch} onChange={(e) => patch({ branch: e.target.value })}>
                <option>main</option>
                <option>develop</option>
                <option>release</option>
              </select>
            </label>
            <label>
              工作树名称
              <input
                placeholder="例如 login-fix"
                value={f.name}
                onChange={(e) => patch({ name: e.target.value, error: '' })}
              />
            </label>
            <p>
              新分支　{f.name || '与工作树同名'}
              <br />
              {f.path}
              {f.name || '…'}
            </p>
          </>
        ) : mode === 'main' ? (
          <>
            <strong>主工作树</strong>
            <p>直接在项目原目录中工作。</p>
            <div className="line">
              <GitBranch />
              main
            </div>
            <p>{root + project}</p>
          </>
        ) : (
          <>
            <strong>恢复会话</strong>
            <p>{session.title}</p>
            <div className="line">
              <GitBranch />
              {session.branch}
            </div>
            <p>{f.path + session.branch.split('/').pop()}</p>
            {session.missing ? (
              <div className="warn">
                {f.confirm
                  ? '确认从原分支重建？未提交的改动无法找回。'
                  : '原工作树已删除，原分支仍在。可重建后恢复终端会话。'}
                {f.confirm && <Action onClick={() => patch({ confirm: false })}>取消重建</Action>}
              </div>
            ) : (
              <p>将打开原工作树，继续上次的 Claude Code 对话。</p>
            )}
            {!f.ready && <p>恢复前需先设置 Claude Code。</p>}
          </>
        )}
      </div>
      <aside>
        <div className="line">
          <History />
          <strong>代理会话历史</strong>
        </div>
        <label className="line search">
          <Search />
          <input
            placeholder="搜索会话或分支"
            value={f.query}
            onChange={(e) => patch({ query: e.target.value })}
          />
        </label>
        {f.results.map((x) => (
          <button
            key={x.title}
            aria-pressed={session === x || session?.branch === x.branch}
            onClick={() => patch({ mode: 'history', session: x, confirm: false, error: '' })}
          >
            <div className="line small">
              <AgentIcon agent="claude" size={16} />
              Claude Code · {x.time}
            </div>
            {x.title}
            <p>
              {x.branch}
              {x.missing ? ' · 工作树缺失' : ''}
            </p>
          </button>
        ))}
        {!f.results.length && (
          <p>
            {f.history.length
              ? '没有匹配的会话'
              : '暂无历史会话。创建工作树并开始对话后，可从这里继续。'}
          </p>
        )}
      </aside>
    </div>
  )
}
export function Proposal({ flow: f }) {
  const Page = { setup: Setup, team: Team, projects: Projects, workspace: Workspace }[
    f.currentStep.id
  ]
  return (
    <fieldset className="proposal" disabled={!!f.busy}>
      <Page f={f} />
    </fieldset>
  )
}
