// 智能体配置文件编辑 · 原型交互
// 全部为内存演示数据；保存/冲突/创建/读取失败为演示模拟，重置恢复。
// JSON 校验为真实 JSON.parse；TOML/YAML 不真实解析（评审区可注入校验失败演示拦截）。
const $ = (id) => document.getElementById(id)

const DEMO_HOME = 'C:\\Users\\demo'
const agents = {
  claude: {
    label: 'Claude',
    cmd: 'claude',
    icon: 'C',
    homepage: 'https://code.claude.com/docs',
    isDefault: true
  },
  codex: {
    label: 'Codex',
    cmd: 'codex',
    icon: 'Cx',
    homepage: 'https://github.com/openai/codex'
  },
  dsh: {
    label: 'DeepSeek Harness',
    cmd: 'dsh-tui',
    icon: 'DS',
    homepage: 'https://github.com/deepseek-ai/deepseek-harness'
  }
}
const availableAgents = [
  {
    label: 'Gemini',
    cmd: 'gemini',
    icon: 'G',
    homepage: 'https://github.com/google-gemini/gemini-cli'
  },
  { label: 'OpenCode', cmd: 'opencode', icon: 'OC', homepage: 'https://opencode.ai/docs/cli/' }
]

const seedFiles = {
  claude: [
    {
      id: 'settings.json',
      format: 'json',
      dir: `${DEMO_HOME}\\.claude`,
      desc: 'Claude Code 用户设置；env 块可写入 ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN。',
      exists: true,
      content:
        '{\n  "env": {\n    "ANTHROPIC_BASE_URL": "https://api.anthropic.com",\n    "ANTHROPIC_AUTH_TOKEN": "sk-ant-demo-0000"\n  },\n  "permissions": {\n    "allow": ["Bash(git status)", "Bash(git diff:*)"]\n  }\n}\n'
    }
  ],
  codex: [
    {
      id: 'config.toml',
      format: 'toml',
      dir: `${DEMO_HOME}\\.codex`,
      desc: 'Codex 主配置（系统目录）。使用托管账号启动会话时，Orca 会把此文件同步到托管运行目录。',
      exists: true,
      content:
        'model = "gpt-5-codex"\nmodel_provider = "openai"\n\n[model_providers.openai]\nname = "OpenAI"\nbase_url = "https://api.openai.com/v1"\nwire_api = "responses"\n'
    },
    {
      id: 'auth.json',
      format: 'json',
      dir: `${DEMO_HOME}\\.codex`,
      desc: 'Codex 凭据。OPENAI_API_KEY 用于 API Key 接入；登录凭据由工具自己维护。',
      exists: true,
      content: '{\n  "OPENAI_API_KEY": "sk-demo-0000"\n}\n'
    }
  ],
  dsh: [
    {
      id: 'cordis.patch.yml',
      format: 'yaml',
      dir: `${DEMO_HOME}\\.dsh`,
      desc: 'DSH 补丁配置（顶层序列）。orca-managed-dsh-hooks 标记区由 Orca 安装时重写，请编辑标记区以外的内容。',
      exists: true,
      content:
        "# 用户自己的补丁行（演示）\n- insert:\n    - id: demo-plugin\n      name: 'demo-plugin'\n\n# >>> orca-managed-dsh-hooks (managed by Orca; do not edit) >>>\n- insert:\n    - id: orca-agent-hooks\n      name: '@deepseek-ai/dsh-hooks-claude-code'\n      config:\n        configPath: 'C:\\Users\\demo\\.orca\\dsh-hooks.yml'\n# <<< orca-managed-dsh-hooks <<<\n"
    },
    {
      id: '.credentials.yaml',
      format: 'yaml',
      dir: `${DEMO_HOME}\\.dsh`,
      desc: 'DSH 本地凭据（version: 1 + refs: 映射）。工具监听此文件，保存后自动热加载；此处只校验 YAML 语法。',
      exists: true,
      content: 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-demo-0000\n'
    }
  ]
}

let files, openAgent, selected, draft, baseline, saveStatus, readError, retryDone
let conflictArmed, conflictResolved, saving, pendingAction

const scenario = () => $('scenario').value
const findFile = (agent, fileId) => files[agent].find((f) => f.id === fileId)
const isDirty = () => selected !== null && draft !== null && draft !== (baseline ?? '')
const filePath = (f) => `${f.dir}\\${f.id}`

function reset() {
  files = structuredClone(seedFiles)
  openAgent = 'claude'
  selected = null
  draft = null
  baseline = null
  saveStatus = null
  readError = scenario() === 'readfail'
  retryDone = false
  conflictArmed = scenario() === 'conflict'
  conflictResolved = false
  saving = false
  pendingAction = null
  if (scenario() === 'missing') {
    files.claude[0].exists = false
    files.claude[0].content = ''
  }
  render()
}

// ---- 渲染 ----
const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const chevronSvg =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
const linkSvg =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>'

function existsTag(f) {
  return f.exists
    ? '<span class="tag tag-success">存在</span>'
    : '<span class="tag tag-neutral">不存在</span>'
}

function configSectionHtml(agent) {
  if (scenario() === 'wsl' && agent === 'claude') {
    return `<div class="config-section"><span class="label">配置文件</span>
      <div class="config-unsupported">当前选中的 Claude 托管账号运行在 WSL。第一期不支持编辑 WSL 内的配置文件；请改用本机（Windows）账号目录，或在 WSL 内自行编辑。</div></div>`
  }
  const list = files[agent]
    .map(
      (
        f
      ) => `<button type="button" class="config-file" data-action="select" data-agent="${agent}" data-file="${esc(f.id)}" aria-current="${selected && selected.agent === agent && selected.fileId === f.id}">
        <span class="fname">${esc(f.id)}</span>${existsTag(f)}<span class="fpath">${esc(filePath(f))}</span></button>`
    )
    .join('')
  return `<div class="config-section"><span class="label">配置文件</span>
    <div class="config-file-list" id="files-${agent}">${list}</div>
    <div id="editor-${agent}">${editorHtml(agent)}</div></div>`
}

function editorHtml(agent) {
  if (!selected || selected.agent !== agent) {
    return '<p class="desc" style="margin:0;font-size:11px;color:var(--muted-foreground)">选择上方文件开始编辑。</p>'
  }
  const f = findFile(agent, selected.fileId)
  if (readError && agent === 'claude' && f.id === 'settings.json' && !retryDone) {
    return `<div class="config-error"><span>读取失败（演示）：EACCES，权限不足，无法读取 ${esc(f.id)}。</span>
      <button type="button" class="btn btn-secondary" data-action="retry" data-agent="${agent}">重试</button></div>`
  }
  const note =
    agent === 'claude' && f.id === 'settings.json'
      ? '<div class="config-note">智能体默认环境已设置 ANTHROPIC_BASE_URL；启动会话时环境变量优先于此文件中的同名值。</div>'
      : ''
  const missingNote = f.exists
    ? ''
    : '<div class="config-note info">文件不存在；保存将创建文件（含父目录），新文件仅当前用户可读写。</div>'
  const st = saveStatus && saveStatus.agent === agent ? saveStatus : null
  return `<div class="config-editor">
    <div class="config-editor-head"><span class="fname">${esc(f.id)}</span>${existsTag(f)}<span class="fpath">${esc(filePath(f))}</span></div>
    <p class="desc">${esc(f.desc)}</p>
    ${note}
    ${missingNote}
    <textarea id="ta-${agent}" spellcheck="false" aria-label="编辑 ${esc(f.id)}">${esc(draft ?? '')}</textarea>
    <div class="config-actions">
      <button type="button" class="btn btn-primary" data-action="save" data-agent="${agent}" ${saving || draft === (baseline ?? '') ? 'disabled' : ''}>保存</button>
      <button type="button" class="btn btn-secondary" data-action="reload" data-agent="${agent}" ${st && st.showReload ? '' : 'hidden'}>重新加载</button>
      <span class="config-status ${st ? st.kind : ''}" id="status-${agent}" role="status">${st ? esc(st.text) : ''}</span>
    </div>
  </div>`
}

function rowHtml(agent) {
  const a = agents[agent]
  const isOpen = openAgent === agent
  const envField =
    agent === 'claude'
      ? `<div class="static-field"><label>环境</label><input class="input" value="ANTHROPIC_BASE_URL=https://claude-proxy.demo.example.com" disabled title="原型静态控件" /></div>`
      : ''
  return `<div class="agent-row">
    <div class="agent-row-main">
      <div class="agent-icon">${a.icon}</div>
      <div class="agent-id"><div class="name">${a.label}</div><div class="cmd">${a.cmd}</div></div>
      <div class="agent-controls">
        <div class="seg" role="radiogroup" aria-label="${a.label} 可用性（原型静态控件）">
          <label class="seg-opt"><input type="radio" name="avail-${agent}" checked disabled /><span>启用</span></label>
          <label class="seg-opt"><input type="radio" name="avail-${agent}" disabled /><span>已禁用</span></label>
        </div>
        ${
          a.isDefault
            ? '<button type="button" class="btn btn-secondary" disabled title="默认智能体（原型静态控件）">✓ 默认</button>'
            : '<button type="button" class="btn btn-ghost" disabled title="设置为默认值（原型静态控件）">设置默认值</button>'
        }
        <a class="icon-btn" href="${a.homepage}" target="_blank" rel="noopener noreferrer" title="文档">${linkSvg}</a>
        <button type="button" class="icon-btn chevron" data-action="toggle" data-agent="${agent}" aria-expanded="${isOpen}" aria-label="${isOpen ? '折叠命令覆盖' : '扩展命令覆盖'}">${chevronSvg}</button>
      </div>
    </div>
    <div class="agent-expand" ${isOpen ? '' : 'hidden'}>
      <div class="static-field"><label>命令</label><input class="input" value="${a.cmd}" disabled title="原型静态控件" /></div>
      <div class="static-field"><label>参数</label><input class="input" placeholder="无默认参数" disabled title="原型静态控件" /></div>
      ${envField}
      <p class="expand-hint">覆盖二进制路径或名称，并编辑此智能体的默认启动参数或环境。</p>
      ${configSectionHtml(agent)}
    </div>
  </div>`
}

function render() {
  $('agentList').innerHTML = Object.keys(agents).map(rowHtml).join('')
  $('availableList').innerHTML = availableAgents
    .map(
      (a) => `<div class="agent-row" style="opacity:0.7">
        <div class="agent-row-main">
          <div class="agent-icon">${a.icon}</div>
          <div class="agent-id"><div class="name">${a.label}</div><div class="cmd">${a.cmd}</div></div>
          <div class="agent-controls">
            <a class="icon-btn" href="${a.homepage}" target="_blank" rel="noopener noreferrer" title="安装">${linkSvg}</a>
          </div>
        </div>
      </div>`
    )
    .join('')
}

// 局部刷新：不重建 textarea，保留焦点与光标
function refreshSaveButton(agent) {
  const btn = document.querySelector(`[data-action="save"][data-agent="${agent}"]`)
  if (btn) {
    btn.disabled = saving || draft === (baseline ?? '')
  }
}
function setStatus(agent, kind, text, showReload = false) {
  saveStatus = { agent, kind, text, showReload }
  const node = $(`status-${agent}`)
  if (node) {
    node.className = `config-status ${kind}`
    node.textContent = text
  }
  const reload = document.querySelector(`[data-action="reload"][data-agent="${agent}"]`)
  if (reload) {
    reload.hidden = !showReload
  }
}
function refreshFileBadges(agent) {
  const list = $(`files-${agent}`)
  if (!list) {
    return
  }
  list.querySelectorAll('.config-file').forEach((row) => {
    const f = findFile(agent, row.dataset.file)
    const tag = row.querySelector('.tag')
    if (tag) {
      tag.outerHTML = existsTag(f)
    }
  })
  const head = document.querySelector(`#editor-${agent} .config-editor-head .tag`)
  if (head && selected && selected.agent === agent) {
    head.outerHTML = existsTag(findFile(agent, selected.fileId))
  }
}

// ---- 行为 ----
function loadFile(agent, fileId) {
  const f = findFile(agent, fileId)
  selected = { agent, fileId }
  baseline = f.exists ? f.content : null
  draft = f.exists ? f.content : ''
  saveStatus = null
  render()
}

function selectFile(agent, fileId) {
  if (scenario() === 'readfail' && agent === 'claude' && fileId === 'settings.json' && !retryDone) {
    selected = { agent, fileId }
    readError = true
    draft = null
    baseline = null
    saveStatus = null
    render()
    return
  }
  readError = false
  loadFile(agent, fileId)
}

function guard(action) {
  if (isDirty()) {
    pendingAction = action
    $('discardDialog').showModal()
    return
  }
  perform(action)
}
function perform(action) {
  if (action.type === 'select') {
    selectFile(action.agent, action.fileId)
  } else if (action.type === 'collapse') {
    openAgent = null
    selected = null
    draft = null
    baseline = null
    saveStatus = null
    render()
  } else if (action.type === 'reload') {
    doReload()
  }
}

function externalEdit(f) {
  if (f.format === 'json') {
    const next = f.content.replace(/sk-[A-Za-z0-9-]+/, 'sk-external-9999')
    return next !== f.content ? next : f.content
  }
  return `${f.content}\n# 外部修改（演示）\n`
}
function doReload() {
  const f = findFile(selected.agent, selected.fileId)
  f.content = externalEdit(f)
  f.exists = true
  baseline = f.content
  draft = baseline
  conflictArmed = false
  conflictResolved = true
  saveStatus = null
  render()
  setStatus(selected.agent, 'ok', '已重新加载磁盘内容')
}

function validate(f, text) {
  if (f.format === 'json') {
    try {
      JSON.parse(text)
      return null
    } catch (e) {
      return `JSON 格式错误：${e.message}`
    }
  }
  if ($('injectInvalid').checked) {
    return `${f.format.toUpperCase()} 格式错误（演示注入）：第 2 行存在无法解析的 token`
  }
  return null
}

function save(agent) {
  if (saving || !selected || selected.agent !== agent || draft === (baseline ?? '')) {
    return
  }
  const f = findFile(agent, selected.fileId)
  saving = true
  refreshSaveButton(agent)
  setStatus(agent, 'ok', '保存中…')
  setTimeout(() => {
    saving = false
    const err = validate(f, draft)
    if (err) {
      setStatus(agent, 'err', err)
      refreshSaveButton(agent)
      return
    }
    if (conflictArmed && !conflictResolved) {
      setStatus(agent, 'err', '文件已被外部修改，保存已拦截；磁盘未写入。', true)
      refreshSaveButton(agent)
      return
    }
    f.content = draft
    f.exists = true
    baseline = draft
    refreshFileBadges(agent)
    setStatus(agent, 'ok', '已保存 · 新起的会话生效')
    refreshSaveButton(agent)
  }, 200)
}

// ---- 事件 ----
$('agentList').addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]')
  if (!el) {
    return
  }
  const { action, agent, file } = el.dataset
  if (action === 'toggle') {
    if (openAgent === agent) {
      guard({ type: 'collapse' })
    } else if (isDirty()) {
      pendingAction = { type: 'collapseThenOpen', agent }
      $('discardDialog').showModal()
    } else {
      openAgent = agent
      selected = null
      draft = null
      baseline = null
      saveStatus = null
      render()
    }
  } else if (action === 'select') {
    if (selected && selected.agent === agent && selected.fileId === file) {
      return
    }
    guard({ type: 'select', agent, fileId: file })
  } else if (action === 'save') {
    save(agent)
  } else if (action === 'reload') {
    guard({ type: 'reload' })
  } else if (action === 'retry') {
    retryDone = true
    readError = false
    loadFile(agent, 'settings.json')
  }
})
$('agentList').addEventListener('input', (event) => {
  if (!event.target.matches('textarea')) {
    return
  }
  draft = event.target.value
  const agent = event.target.id.replace('ta-', '')
  refreshSaveButton(agent)
  if (saveStatus && saveStatus.agent === agent) {
    setStatus(agent, '', '')
  }
})

$('discardCancel').onclick = () => {
  pendingAction = null
  $('discardDialog').close()
}
$('discardConfirm').onclick = () => {
  $('discardDialog').close()
  const action = pendingAction
  pendingAction = null
  if (!action) {
    return
  }
  if (action.type === 'collapseThenOpen') {
    perform({ type: 'collapse' })
    openAgent = action.agent
    render()
    return
  }
  perform(action)
}

$('scenario').onchange = () => reset()
$('theme').onchange = () =>
  document.documentElement.classList.toggle('dark', $('theme').value === 'dark')
$('reset').onclick = () => {
  $('scenario').value = 'normal'
  $('injectInvalid').checked = false
  reset()
}
$('references').onclick = () => $('referencesDialog').showModal()
$('evidence').onclick = () => $('evidenceDialog').showModal()

reset()
