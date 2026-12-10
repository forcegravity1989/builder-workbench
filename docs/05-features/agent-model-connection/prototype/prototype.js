'use strict'

const $ = (id) => document.getElementById(id)
const protocols = {
  chat: 'OpenAI Chat Completions',
  responses: 'OpenAI Responses',
  anthropic: 'Anthropic Messages',
  gemini: 'Gemini API'
}
const openCodeExit = {
  client: 'OpenCode',
  help: '先退出会读取这份配置的本机 OpenCode 1.x 和 2.x，包括 Monica 内、外部客户端及后台服务。只用 /new 新建会话不算退出。写入完成后再启动 OpenCode。'
}
const agents = [
  {
    id: 'claude',
    name: 'Claude Code',
    cmd: 'claude',
    protocols: ['anthropic'],
    path: '~/.claude/settings.json',
    source: '用户已有环境变量：ANTHROPIC_AUTH_TOKEN',
    field: '默认模型'
  },
  {
    id: 'oc1',
    name: 'OpenCode 1.x',
    cmd: 'opencode',
    protocols: ['chat'],
    path: '~/.config/opencode/opencode.jsonc',
    source: '用户已有环境变量：DEMO_OPENCODE_KEY',
    exit: openCodeExit,
    field: '默认模型'
  },
  {
    id: 'oc2',
    name: 'OpenCode 2.x',
    cmd: 'opencode2 --standalone',
    protocols: ['chat', 'responses'],
    path: '~/.config/opencode/opencode.jsonc',
    source: '用户已有环境变量：DEMO_OPENCODE_KEY',
    exit: openCodeExit,
    field: '默认模型'
  },
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    cmd: 'dsh-tui . --backend=dsh',
    protocols: ['chat', 'responses', 'anthropic', 'gemini'],
    path: '~/.dsh/profiles/dsh-tui/cordis.patch.yml',
    source: '智能体凭据文件：~/.dsh/.credentials.yaml',
    exit: {
      client: 'DeepSeek Harness',
      help: '先退出所有读取这份配置的本机 DeepSeek Harness 客户端及后台服务，包括 Monica 内和外部。只在已打开的客户端里新建会话不算退出。写入完成后再启动 DeepSeek Harness。'
    },
    field: '默认模型'
  }
]
const demoIds = {
  chat: 'team-coder',
  responses: 'team-coder-responses',
  anthropic: 'claude-demo',
  gemini: 'gemini-demo'
}
let providers = []
let connections = {}
let unreadableConfigs = new Set()
let expanded = ''
let returnAgent = ''
let draft = null
let confirmation = null
let nextId = 0
let nextEndpointId = 0
let noticeTimer

function node(tag, text = '', className = '') {
  const result = document.createElement(tag)
  result.textContent = text
  result.className = className
  return result
}

function button(text, action, style = 'secondary') {
  const result = node('button', text, `btn btn-${style}`)
  result.type = 'button'
  result.addEventListener('click', action)
  return result
}

function label(text, input) {
  const result = node('label', text, 'field')
  result.append(input)
  return result
}

function select(options, current = '') {
  const result = node('select', '', 'input')
  Object.entries(options).forEach(([value, name]) => result.add(new Option(name, value)))
  result.value = current
  return result
}

function showMessage(target, text, success = false) {
  target.textContent = text
  target.hidden = !text
  target.classList.toggle('success', success)
}

function notify(text) {
  clearTimeout(noticeTimer)
  showMessage($('notice'), text)
  noticeTimer = setTimeout(() => showMessage($('notice'), ''), 2400)
}

function go(page, focus = true) {
  const accounts = page === 'accounts'
  $('accounts').hidden = !accounts
  $('agents').hidden = accounts
  $('crumb').textContent = accounts ? 'AI 供应商账户' : '智能体'
  $('nav-accounts').toggleAttribute('aria-current', accounts)
  $('nav-agents').toggleAttribute('aria-current', !accounts)
  $(`nav-${page}`).setAttribute('aria-current', 'page')
  if (!accounts) {
    renderAgents()
    if (returnAgent) {
      document.querySelector(`[data-agent="${returnAgent}"] > summary`)?.focus()
      returnAgent = ''
      return
    }
  }
  if (focus) {
    $(`nav-${page}`).focus()
  }
}

function endpoint() {
  return {
    id: ++nextEndpointId,
    protocol: 'anthropic',
    url: '',
    models: [],
    selected: '',
    listFeedback: ''
  }
}

function normalizedUrl(text) {
  try {
    const url = new URL(text.trim())
    return ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href
      : ''
  } catch {
    return ''
  }
}

function updateModelMenu(entry, menu, feedback, test, remove) {
  menu.replaceChildren()
  menu.add(new Option('选择模型', ''))
  for (const model of entry.models) {
    menu.add(new Option(`${model.id} · ${model.source}`, model.id))
  }
  menu.value = entry.selected
  const active = entry.models.find(({ id }) => id === entry.selected)
  showMessage(
    feedback,
    active ? active.check || '模型尚未测试' : '',
    active?.check === '模型已响应'
  )
  test.disabled = remove.disabled = !active
}

function renderEndpoints(focusLast = false) {
  $('endpoints').replaceChildren()
  draft.entries.forEach((entry, index) => {
    const fieldset = node('fieldset', '', 'endpoint')
    fieldset.append(node('legend', `端点 ${index + 1}`))
    const fields = node('div', '', 'fields')
    const protocol = select(protocols, entry.protocol)
    const url = node('input', '', 'input')
    url.type = 'url'
    url.required = true
    url.value = entry.url
    url.placeholder = 'https://gateway.example.test/anthropic'
    fields.append(label('API 协议', protocol), label('端点地址', url))
    const listFeedback = node('p', entry.listFeedback, 'feedback')
    listFeedback.setAttribute('role', 'status')
    const feedback = node('p', '', 'feedback')
    feedback.setAttribute('role', 'status')
    const modelMenu = select({ '': '选择模型' })
    modelMenu.setAttribute('aria-label', `端点 ${index + 1} 的模型`)
    const refresh = () => updateModelMenu(entry, modelMenu, feedback, test, remove)
    const clearChecks = () => {
      entry.models.forEach((model) => {
        model.check = ''
      })
      entry.listFeedback = listFeedback.textContent = ''
      refresh()
    }
    protocol.addEventListener('change', () => {
      entry.protocol = protocol.value
      clearChecks()
    })
    url.addEventListener('input', () => {
      entry.url = url.value
      clearChecks()
    })
    modelMenu.addEventListener('change', () => {
      entry.selected = modelMenu.value
      refresh()
    })
    const test = button('测试模型', () => {
      const active = entry.models.find(({ id }) => id === entry.selected)
      active.check = !normalizedUrl(entry.url)
        ? '填写有效端点地址后重试'
        : !($('provider-key').value.trim() || draft.existing?.tail)
          ? '填写 API 密钥后重试'
          : $('fault').value === 'auth'
            ? '模型认证失败。检查密钥后重试。'
            : '模型已响应'
      refresh()
    })
    const remove = button(
      '移除模型',
      () => {
        entry.models = entry.models.filter(({ id }) => id !== entry.selected)
        entry.selected = entry.models[0]?.id ?? ''
        refresh()
      },
      'ghost'
    )
    const available = node('div', '', 'actions')
    available.append(
      button('获取模型', () => {
        entry.listFeedback = !normalizedUrl(entry.url)
          ? '填写有效端点地址后重试'
          : !($('provider-key').value.trim() || draft.existing?.tail)
            ? '填写 API 密钥后重试'
            : $('fault').value === 'models'
              ? '端点未提供模型列表，可以手填模型 ID。'
              : '已获取模型列表'
        if (entry.listFeedback === '已获取模型列表') {
          const id = demoIds[entry.protocol]
          if (!entry.models.some((model) => model.id === id)) {
            entry.models.push({ id, source: '获取', check: '' })
          }
          entry.selected = id
        }
        listFeedback.textContent = entry.listFeedback
        refresh()
      })
    )
    if (draft.entries.length > 1) {
      available.append(
        button(
          '移除端点',
          () => {
            draft.entries.splice(index, 1)
            renderEndpoints()
            $('add-endpoint').focus()
          },
          'ghost'
        )
      )
    }
    const modelInput = node('input', '', 'input')
    modelInput.placeholder = '手填模型 ID'
    modelInput.setAttribute('aria-label', `端点 ${index + 1} 手填模型 ID`)
    modelInput.value = entry.manual ?? ''
    modelInput.addEventListener('input', () => {
      entry.manual = modelInput.value
    })
    const addManual = () => {
      const id = modelInput.value.trim()
      if (!id) {
        showMessage(feedback, '先填写模型 ID。')
        modelInput.focus()
        return
      }
      if (!entry.models.some((model) => model.id === id)) {
        entry.models.push({ id, source: '手填', check: '' })
      }
      entry.selected = id
      entry.manual = modelInput.value = ''
      refresh()
    }
    modelInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        addManual()
      }
    })
    const manual = node('div', '', 'model')
    manual.append(modelInput, button('添加模型', addManual))
    const controls = node('div', '', 'model')
    controls.append(modelMenu, test, remove)
    fieldset.append(fields, available, listFeedback, manual, controls, feedback)
    $('endpoints').append(fieldset)
    refresh()
    if (focusLast && index === draft.entries.length - 1) {
      protocol.focus()
    }
  })
}

function openEditor(existing = null) {
  const entries = existing ? structuredClone(existing.entries) : [endpoint()]
  draft = { existing, entries }
  $('provider-form-title').textContent = existing ? '编辑模型供应商' : '添加模型供应商'
  $('provider-name').value = existing?.name ?? ''
  $('provider-key').value = ''
  $('provider-key').required = !existing
  $('provider-key').placeholder = existing ? '留空保留当前密钥' : '仅输入演示密钥'
  $('provider-form').hidden = false
  showMessage($('provider-error'), '')
  renderEndpoints()
  $('provider-name').focus()
}

function closeEditor(focus = true) {
  const previous = draft?.existing?.id
  $('provider-key').value = ''
  draft = null
  $('provider-form').hidden = true
  if (focus) {
    ;(previous ? $(`edit-provider-${previous}`) : $('add-provider'))?.focus()
  }
}

function renderProviders() {
  $('providers').replaceChildren()
  if (returnAgent) {
    const row = node('div', '', 'row')
    row.append(
      node('p', '添加后可回到刚才的智能体。'),
      button('返回模型接入', () => go('agents'))
    )
    $('providers').append(row)
  }
  if (!providers.length) {
    const row = node('div', '', 'row')
    row.append(node('p', '还没有模型供应商。用「+」添加公司网关或自备 API 密钥。'))
    $('providers').append(row)
  }
  for (const provider of providers) {
    const row = node('div', '', 'row')
    const main = node('div')
    const uses = agents.filter((agent) => connections[agent.id]?.providerId === provider.id)
    main.append(
      node('strong', provider.name),
      node(
        'p',
        `${provider.entries.length} 个端点 · 密钥尾号 ${provider.tail}${uses.length ? ` · 用于 ${uses.map(({ name }) => name).join('、')}` : ''}`
      )
    )
    const actions = node('div', '', 'actions')
    const edit = button('编辑', () => openEditor(provider), 'ghost')
    edit.id = `edit-provider-${provider.id}`
    edit.setAttribute('aria-label', `编辑 ${provider.name}`)
    actions.append(
      edit,
      uses.length
        ? button('查看接入', () => {
            expanded = uses[0].id
            returnAgent = expanded
            go('agents')
          })
        : button('删除', () => openConfirm({ type: 'delete', provider }), 'ghost')
    )
    row.append(main, actions)
    $('providers').append(row)
  }
}

function renderAgents() {
  const list = $('agent-list')
  list.replaceChildren()
  for (const agent of agents) {
    const row = node('details', '', 'agent')
    row.dataset.agent = agent.id
    const summary = node('summary', agent.name)
    const meta = node('code', agent.cmd, 'agent-meta')
    summary.append('　', meta)
    row.append(summary)
    row.open = expanded === agent.id
    summary.addEventListener('click', (event) => {
      event.preventDefault()
      expanded = row.open ? '' : agent.id
      renderAgents()
      document.querySelector(`[data-agent="${agent.id}"] > summary`).focus()
    })
    const panel = node('div', '', 'agent-panel')
    panel.append(node('h3', '模型接入'))
    const active = connections[agent.id]
    const shared = agents.find(
      (other) =>
        other.id !== agent.id &&
        other.path === agent.path &&
        other.field === agent.field &&
        connections[other.id]
    )
    if (shared) {
      panel.append(
        node('p', `与 ${shared.name} 共用「${agent.field}」。由原接入管理，不能单独覆盖或解除。`),
        button('查看原接入', () => {
          expanded = shared.id
          returnAgent = shared.id
          go('agents')
        })
      )
      row.append(panel)
      list.append(row)
      continue
    }
    const status = node('p', agentStatus(agent.id))
    status.id = `config-status-${agent.id}`
    panel.append(status)
    if (active) {
      const address = node('p', agentAddress(agent.id))
      address.id = `config-address-${agent.id}`
      panel.append(address)
    }
    const compatible = providers.filter((p) => compatibleChoices(p, agent).length)
    const actions = node('div', '', 'actions')
    if (compatible.length) {
      addAgentPicker(panel, actions, compatible, agent, active)
    } else {
      if (active) {
        panel.append(node('p', '没有可选的兼容端点。已应用的配置保持不变。'))
      }
      actions.append(
        button('去添加模型供应商', () => {
          returnAgent = agent.id
          go('accounts')
          renderProviders()
          openEditor()
        })
      )
    }
    if (active) {
      actions.append(button('解除接入', () => openConfirm({ type: 'remove', agent }), 'ghost'))
    }
    panel.append(actions)
    row.append(panel)
    list.append(row)
  }
  const codex = node('div', '', 'row')
  codex.append(node('strong', 'Codex'), node('p', '沿用原有设置'))
  list.append(codex)
}

function agentStatus(id) {
  const active = connections[id]
  const exit = agents.find((agent) => agent.id === id)?.exit
  const nextSession = exit ? restartHint(exit) : '对新会话生效。'
  if (unreadableConfigs.has(id)) {
    return active
      ? `生效状态未知。上次读到：${active.providerName} / ${active.model}。`
      : '生效状态未知。尚未读到可用配置。'
  }
  return active
    ? `已应用到原生配置：${active.providerName} / ${active.model}。${nextSession}`
    : '尚未接入。当前使用智能体的原生配置。'
}

function agentAddress(id) {
  return `${unreadableConfigs.has(id) ? '上次读到的' : '当前'}端点：${connections[id].url}`
}

function markReadState(id, blocked) {
  if (blocked) {
    unreadableConfigs.add(id)
  } else {
    unreadableConfigs.delete(id)
  }
  const status = $(`config-status-${id}`)
  const address = $(`config-address-${id}`)
  if (status) {
    status.textContent = agentStatus(id)
  }
  if (address && connections[id]) {
    address.textContent = agentAddress(id)
  }
}

function compatibleChoices(provider, agent) {
  return provider.entries.flatMap((entry) =>
    agent.protocols.includes(entry.protocol)
      ? entry.models.map(({ id }) => ({
          model: id,
          url: entry.url,
          protocol: entry.protocol,
          endpointId: entry.id
        }))
      : []
  )
}

function addAgentPicker(panel, actions, compatible, agent, active) {
  const fields = node('div', '', 'fields')
  const providerPick = select(
    Object.fromEntries(compatible.map((p) => [p.id, p.name])),
    compatible.some((p) => p.id === active?.providerId) ? active.providerId : compatible[0].id
  )
  const modelPick = select({})
  const update = node('p')
  let choices
  const preview = button(
    '预览接入',
    () => {
      openConfirm({
        type: 'connect',
        agent,
        provider: compatible.find((p) => p.id === providerPick.value),
        choice: choices[+modelPick.value]
      })
    },
    'primary'
  )
  const refresh = () => {
    const provider = compatible.find((p) => p.id === providerPick.value)
    choices = compatibleChoices(provider, agent)
    const match = choices.findIndex(
      (choice) =>
        provider.id === active?.providerId &&
        choice.model === active.model &&
        choice.endpointId === active.endpointId
    )
    modelPick.replaceChildren(
      new Option('选择端点模型', ''),
      ...choices.map(
        (item, index) =>
          new Option(`${item.model} · ${protocols[item.protocol]} · ${item.url}`, index)
      )
    )
    modelPick.value = match !== -1 ? String(match) : active ? '' : '0'
    const missing =
      active &&
      !compatible.some(
        (candidate) =>
          candidate.id === active.providerId &&
          compatibleChoices(candidate, agent).some(
            (item) => item.model === active.model && item.endpointId === active.endpointId
          )
      )
    const original = choices[match]
    const newer =
      original &&
      (provider.keyVersion !== active.keyVersion ||
        original.url !== active.url ||
        original.protocol !== active.protocol)
    update.textContent = missing
      ? '原端点或模型已不在列表。要换用新的设置，请重新选择。'
      : newer
        ? '供应商有已保存的更新。应用前仍使用原设置。'
        : ''
    update.hidden = !update.textContent
    preview.textContent = newer ? '应用更新' : '预览接入'
    preview.disabled = !modelPick.value
  }
  providerPick.addEventListener('change', refresh)
  modelPick.addEventListener('change', () => {
    preview.disabled = !modelPick.value
  })
  refresh()
  actions.append(preview)
  fields.append(label('供应商', providerPick), label('模型及端点', modelPick))
  panel.append(update, fields)
}

function restartHint({ client }) {
  return `重新启动 ${client}，再新建会话。`
}

function syncConfirmAction() {
  $('apply-confirm').disabled =
    !$('refresh-preview').hidden || (!$('confirm-exit').hidden && !$('client-exited').checked)
}

function openConfirm(context) {
  confirmation = context
  const { type, agent, provider, choice } = context
  const remove = type === 'remove'
  const deleting = type === 'delete'
  const exit = agent?.exit
  const title = deleting
    ? '删除供应商'
    : remove
      ? `解除 ${agent.name} 的模型接入`
      : `接入 ${agent.name}`
  $('confirm-title').textContent = title
  $('confirm-demo-limit').hidden = agent?.id !== 'dsh'
  $('apply-confirm').textContent = deleting ? '删除供应商' : remove ? '解除接入' : '应用到原生配置'
  $('apply-confirm').className = `btn ${deleting ? 'btn-danger' : 'btn-primary'}`
  $('confirm-copy').textContent = deleting
    ? '删除保存的地址、模型和密钥。不会改动订阅账户。'
    : remove
      ? '恢复接入前的相关字段，保留原有登录和无关设置。'
      : '核对 Monica 和外部 CLI 共用的配置和新会话默认模型，确认前不会写入。'
  if (!deleting && !exit) {
    $('confirm-copy').textContent += '已打开的会话不变。'
  }
  $('confirm-exit').hidden = !exit
  $('confirm-exit-help').textContent = exit?.help ?? ''
  $('client-exited-label').textContent = exit
    ? `已退出所有会读取这份配置的 ${exit.client} 客户端和后台服务`
    : ''
  $('client-exited').checked = false
  const details = deleting
    ? [['供应商', provider.name]]
    : [
        ['原生配置', agent.path],
        ['凭据来源', agent.source],
        ['启动方式', `本机 CLI：${agent.cmd}`],
        ...(choice
          ? [
              ['供应商', provider.name],
              ['模型', choice.model],
              ['端点', choice.url]
            ]
          : [])
      ]
  const readers =
    agent && agents.filter((other) => other.id !== agent.id && other.path === agent.path)
  if (readers?.length) {
    details.push(['同时读取', readers.map(({ name }) => name).join('、')])
  }
  $('preview').replaceChildren(
    ...details.map(([key, value]) => {
      const line = node('div')
      line.append(node('dt', key), node('dd', value))
      return line
    })
  )
  showMessage($('confirm-error'), '')
  $('refresh-preview').hidden = true
  $('confirm').showModal()
  if (!deleting) {
    checkPreviewRead()
  } else {
    syncConfirmAction()
  }
}

function dshChoiceConflict({ agent, type }, fault) {
  if (agent.id !== 'dsh') {
    return ''
  }
  if (fault === 'dsh-choice-unknown') {
    return '无法确认本次改动会怎样影响 /model 保存的选择，未写入。请核对原生选择后重新读取。'
  }
  if (fault === 'dsh-saved-dependency') {
    return '本次改动会使 /model 保存的选择失效，未写入。请先在 DeepSeek Harness 改选不依赖本次接入的可用模型，然后退出客户端并重新读取。'
  }
  if (type === 'connect' && fault === 'dsh-saved-model') {
    return 'DeepSeek Harness 会优先使用 /model 保存的选择，未应用接入。请核对原生选择后重新读取。'
  }
  return ''
}

function checkPreviewRead() {
  const fault = $('fault').value
  const scope = fault === 'scope'
  const blocked = scope || fault === 'unreadable'
  const agentId = confirmation.agent.id
  const message = scope
    ? 'Monica 和外部客户端读取不同配置。请核对启动方式和配置位置。'
    : blocked
      ? '无法读回原生配置，生效状态未知。恢复访问权限后重新读取。'
      : dshChoiceConflict(confirmation, fault)
  markReadState(agentId, blocked || (unreadableConfigs.has(agentId) && fault === 'conflict'))
  showMessage($('confirm-error'), message)
  $('refresh-preview').hidden = !message
  syncConfirmAction()
  return Boolean(message)
}

function reset() {
  if ($('confirm').open) {
    $('confirm').close()
  }
  $('fault').value = ''
  providers = []
  connections = {}
  unreadableConfigs = new Set()
  expanded = returnAgent = ''
  nextId = 0
  nextEndpointId = 0
  closeEditor(false)
  if ($('scenario').value === 'existing') {
    const entry = {
      ...endpoint(),
      url: 'https://gateway.example.test/current',
      models: [{ id: 'claude-demo', source: '获取', check: '' }],
      selected: 'claude-demo'
    }
    const provider = {
      id: String(++nextId),
      name: '团队网关',
      tail: 'DEMO',
      keyVersion: 2,
      entries: [entry]
    }
    providers.push(provider)
    connections.claude = {
      providerId: provider.id,
      providerName: provider.name,
      keyVersion: 1,
      endpointId: entry.id,
      url: 'https://gateway.example.test/previous',
      model: 'claude-demo',
      protocol: 'anthropic'
    }
    expanded = 'claude'
  }
  renderProviders()
  go($('scenario').value === 'existing' ? 'agents' : 'accounts', false)
  showMessage($('notice'), '')
}

$('nav-agents').onclick = () => go('agents')
$('nav-accounts').onclick = () => {
  go('accounts')
  renderProviders()
}
$('add-provider').onclick = () => openEditor()
$('add-endpoint').onclick = () => {
  draft.entries.push(endpoint())
  renderEndpoints(true)
}
$('cancel-provider').onclick = () => closeEditor()
$('provider-key').oninput = () => {
  draft.entries.forEach((entry) => {
    entry.listFeedback = ''
    entry.models.forEach((model) => {
      model.check = ''
    })
  })
  renderEndpoints()
}
$('provider-form').onsubmit = (event) => {
  event.preventDefault()
  const name = $('provider-name').value.trim()
  const key = $('provider-key').value.trim()
  if (!name || (!key && !draft.existing)) {
    showMessage($('provider-error'), '填写供应商名称和 API 密钥。')
    return
  }
  if (draft.entries.some((entry) => !normalizedUrl(entry.url) || !entry.models.length)) {
    showMessage($('provider-error'), '每个端点需要有效地址和至少一个模型。')
    return
  }
  if ($('fault').value === 'storage') {
    showMessage($('provider-error'), '无法写入本机供应商记录。未保存，请检查文件访问权限后重试。')
    return
  }
  const previous = draft.existing
  const entries = draft.entries.map(({ id, protocol, url, models, selected, listFeedback }) => ({
    id,
    protocol,
    url: normalizedUrl(url),
    models,
    selected,
    listFeedback
  }))
  const saved = {
    id: previous?.id ?? String(++nextId),
    name,
    entries,
    tail: key ? (key.length > 4 ? key.slice(-4) : '••••') : previous.tail,
    keyVersion: (previous?.keyVersion ?? 0) + Number(Boolean(key))
  }
  providers = [...providers.filter((p) => p.id !== saved.id), saved]
  renderProviders()
  closeEditor(false)
  $(`edit-provider-${saved.id}`).focus()
  notify('供应商已保存。到「智能体」应用配置。')
}

$('cancel-confirm').onclick = () => $('confirm').close()
$('client-exited').onchange = syncConfirmAction
$('refresh-preview').onclick = () => {
  $('client-exited').checked = false
  if ($('fault').value === 'conflict') {
    showMessage($('confirm-error'), '外部修改仍存在。保留现有文件；处理冲突后再回来重试。')
    return
  }
  if ($('fault').value === 'transient-conflict') {
    $('fault').value = ''
    const context = confirmation
    $('confirm').close()
    openConfirm(context)
    $('confirm-copy').textContent += ' 原生配置已重新读取，请核对后应用。'
    return
  }
  checkPreviewRead()
}
$('apply-confirm').onclick = () => {
  if ($('apply-confirm').disabled) {
    return
  }
  const { type, provider, agent, choice } = confirmation
  if (agent?.id === 'dsh' && checkPreviewRead()) {
    $('client-exited').checked = false
    $('refresh-preview').focus()
    return
  }
  if (type !== 'delete' && ['conflict', 'transient-conflict'].includes($('fault').value)) {
    markReadState(agent.id, true)
    showMessage($('confirm-error'), `${agent.path} 的「${agent.field}」被外部修改，未写入。`)
    $('refresh-preview').hidden = false
    syncConfirmAction()
    $('refresh-preview').focus()
    return
  }
  if (type !== 'delete' && $('fault').value === 'write') {
    showMessage($('confirm-error'), '未能写入原生配置。现有接入未更改，可取消并重试。')
    return
  }
  if (type === 'connect') {
    connections[agent.id] = {
      ...choice,
      providerId: provider.id,
      providerName: provider.name,
      keyVersion: provider.keyVersion
    }
  } else if (type === 'remove') {
    delete connections[agent.id]
  } else {
    providers = providers.filter((p) => p.id !== provider.id)
  }
  if (agent) {
    markReadState(agent.id, false)
  }
  $('confirm').close()
  renderProviders()
  if (agent) {
    renderAgents()
    document.querySelector(`[data-agent="${agent.id}"] > summary`).focus()
  } else {
    $('add-provider').focus()
  }
  notify(
    type === 'connect'
      ? agent.exit
        ? `已应用到原生配置。${restartHint(agent.exit)}`
        : '已应用到原生配置。新建会话后使用所选模型。'
      : type === 'remove'
        ? `已解除接入。保留原有登录和无关设置。${agent.exit ? restartHint(agent.exit) : ''}`
        : '供应商已删除。'
  )
}
$('theme').onclick = () => {
  const dark = document.documentElement.classList.toggle('dark')
  $('theme').setAttribute('aria-pressed', String(dark))
  $('theme').textContent = dark ? '切换浅色' : '切换深色'
}
$('scenario').onchange = reset
$('reset').onclick = reset
reset()
