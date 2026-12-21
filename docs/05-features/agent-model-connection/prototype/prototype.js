'use strict'

const {
  autoFirst,
  builtInCredential,
  builtInDefinitions,
  credentialLabels,
  defaultBuiltIn,
  finishAxodendronLogin,
  fixtureBuiltInModels,
  listedProviders,
  providerIcon,
  providerOption,
  renderAxodendron,
  updateAddProviderSelect
} = window.amcBuiltIns

const $ = (id) => document.getElementById(id)
const protocols = {
  chat: 'OpenAI Chat',
  responses: 'OpenAI Responses',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini'
}
const openCodeRestart = {
  client: 'OpenCode'
}
const agents = [
  {
    id: 'claude',
    name: 'Claude Code',
    cmd: 'claude',
    protocols: ['anthropic'],
    path: '~/.claude/settings.json',
    source: '原生设置 env.ANTHROPIC_API_KEY（明文，界面脱敏）',
    field: '默认模型'
  },
  {
    id: 'oc1',
    name: 'OpenCode 1.x',
    cmd: 'opencode',
    protocols: ['chat'],
    path: '~/.config/opencode/opencode.jsonc',
    source: 'Monica 私有凭据文件（原生配置引用）',
    restart: openCodeRestart,
    field: '默认模型'
  },
  {
    id: 'oc2',
    name: 'OpenCode 2.x',
    cmd: 'opencode2 --standalone',
    protocols: ['chat'],
    path: '~/.config/opencode/opencode.jsonc',
    source: 'Monica 私有凭据文件（原生配置引用）',
    restart: openCodeRestart,
    field: '默认模型'
  },
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    cmd: 'dsh-tui . --backend=dsh',
    protocols: ['chat'],
    path: '~/.dsh/profiles/dsh-tui/cordis.patch.yml',
    source: '智能体凭据文件：~/.dsh/.credentials.yaml',
    restart: {
      client: 'DeepSeek Harness'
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
let nativeDocuments = {}
let agentDrafts = {}
let expanded = ''
let returnAgent = ''
let draft = null
let activeModelTest = null
let confirmation = null
let nextId = 0
let nextEndpointId = 0
let noticeTimer
let pendingGtsRead
const pendingManualKeys = new Map()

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

function notify(text, duration = 2400) {
  clearTimeout(noticeTimer)
  showMessage($('notice'), text)
  if (duration > 0) {
    noticeTimer = setTimeout(() => showMessage($('notice'), ''), duration)
  }
}

function go(page, focus = true) {
  for (const id of ['accounts', 'agents', 'axodendron']) {
    $(id).hidden = page !== id
    $(`nav-${id}`).removeAttribute('aria-current')
  }
  $('crumb').textContent = { accounts: 'AI 提供商账户', agents: '代理', axodendron: '建木账户' }[
    page
  ]
  $(`nav-${page}`).setAttribute('aria-current', 'page')
  if (page === 'accounts') {
    renderProviders()
  } else if (page === 'axodendron') {
    renderAxodendron()
  } else {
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
    selected: ''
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

function renderProtocolTabs() {
  const selected = draft.entries.find((entry) => entry.protocol === draft.activeProtocol)
  $('protocol-tabs').replaceChildren(
    ...draft.entries.map((entry) => {
      const tab = button(
        protocols[entry.protocol],
        () => {
          draft.activeProtocol = entry.protocol
          renderProtocolTabs()
          $(`protocol-tab-${entry.protocol}`).focus()
        },
        'secondary'
      )
      tab.id = `protocol-tab-${entry.protocol}`
      tab.setAttribute('role', 'radio')
      tab.setAttribute('aria-checked', String(entry === selected))
      tab.setAttribute('aria-controls', 'protocol-panel')
      tab.tabIndex = entry === selected ? 0 : -1
      tab.dataset.configured = String(Boolean(entry.url.trim()))
      tab.addEventListener('keydown', (event) => {
        const index = draft.entries.indexOf(entry)
        const target =
          event.key === 'ArrowRight'
            ? (index + 1) % draft.entries.length
            : event.key === 'ArrowLeft'
              ? (index + draft.entries.length - 1) % draft.entries.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? draft.entries.length - 1
                  : null
        if (target !== null) {
          event.preventDefault()
          draft.activeProtocol = draft.entries[target].protocol
          renderProtocolTabs()
          $(`protocol-tab-${draft.activeProtocol}`).focus()
        }
      })
      return tab
    })
  )
  $('protocol-panel').setAttribute('aria-labelledby', `protocol-tab-${selected.protocol}`)
  $('protocol-base-url').value = selected.url
}

function supplierModels() {
  const items = new Map((draft.modelIds ?? []).map((id) => [id, { id, sources: [] }]))
  for (const entry of draft.entries) {
    for (const model of entry.models) {
      const item = items.get(model.id) ?? { id: model.id, sources: [] }
      item.sources.push({ entry, model })
      items.set(model.id, item)
    }
  }
  return autoFirst([...items.values()])
}

function stopModelTest(render = true) {
  clearTimeout(activeModelTest?.timer)
  activeModelTest = null
  if (draft && render) {
    renderProviderModels()
  }
}

function toggleModelTest(singleModel) {
  if (activeModelTest) {
    if (activeModelTest.singleModel === singleModel) {
      stopModelTest()
    }
    return
  }
  const configured = draft.entries.filter((entry) => normalizedUrl(entry.url))
  const definition = builtInDefinitions.find(({ id }) => id === draft.existing?.id)
  const hasKey = definition
    ? builtInCredential(definition.id) === 'ready'
    : Boolean($('provider-key').value.trim())
  const models = singleModel ? [singleModel] : supplierModels().map(({ id }) => id)
  const tasks = configured.flatMap((entry, index) => models.map((id) => ({ entry, index, id })))
  if (!tasks.length) {
    return
  }
  const run = { singleModel, targets: new Set(models), total: tasks.length, completed: 0 }
  activeModelTest = run
  showMessage($('provider-error'), '')
  renderProviderModels()
  function next() {
    if (activeModelTest !== run) {
      return
    }
    const { entry, index, id } = tasks[run.completed]
    const failed =
      !hasKey || $('fault').value === 'auth' || ($('fault').value === 'partial-auth' && index > 0)
    const message = !hasKey
      ? '填写 API 密钥后重试'
      : failed
        ? '模型认证失败，检查密钥或地址后重试'
        : '模型已响应'
    let model = entry.models.find((item) => item.id === id)
    if (!failed && !model) {
      model = { id, source: '测试', check: '', enabled: false }
      entry.models.push(model)
    }
    if (model) {
      model.check = message
      if (!failed) {
        model.enabled = true
      }
    }
    const results = draft.testResults.get(id) ?? new Map()
    results.set(entry.protocol, { kind: failed ? 'failure' : 'success', message, url: entry.url })
    draft.testResults.set(id, results)
    run.completed++
    if (run.completed === run.total) {
      stopModelTest()
    } else {
      renderProviderModels()
      run.timer = setTimeout(next, 400)
    }
  }
  run.timer = setTimeout(next, 400)
}

function hideProtocolTooltips() {
  document.querySelectorAll('.protocol-tooltip').forEach((tooltip) => {
    tooltip.hidden = true
  })
}

function positionProtocolTooltip(trigger, tooltip) {
  const bounds = trigger.getBoundingClientRect()
  const width = tooltip.getBoundingClientRect().width
  const height = tooltip.getBoundingClientRect().height
  tooltip.style.left = `${Math.max(12, Math.min(bounds.left, innerWidth - width - 12))}px`
  tooltip.style.top = `${bounds.top >= height + 20 ? bounds.top - height - 8 : Math.min(bounds.bottom + 8, innerHeight - height - 12)}px`
}

function showProtocolTooltip(trigger, tooltip) {
  hideProtocolTooltips()
  tooltip.hidden = false
  positionProtocolTooltip(trigger, tooltip)
}

function repositionProtocolTooltips() {
  document.querySelectorAll('.protocol-tooltip:not([hidden])').forEach((tooltip) => {
    const trigger = tooltip.parentElement
    const bounds = trigger.getBoundingClientRect()
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) {
      tooltip.hidden = true
    } else {
      positionProtocolTooltip(trigger, tooltip)
    }
  })
}

function renderProviderModels() {
  hideProtocolTooltips()
  const list = $('provider-models')
  const focused = list.contains(document.activeElement) ? document.activeElement.id : ''
  const scroll = list.scrollTop
  list.replaceChildren()
  const items = supplierModels()
  const running = activeModelTest
  const batch = running && !running.singleModel
  const testAll = $('test-provider-models')
  testAll.textContent = batch ? '停止测试' : '测试模型'
  testAll.disabled =
    !batch &&
    Boolean(running || !items.length || !draft.entries.some((entry) => normalizedUrl(entry.url)))
  $('fetch-provider-models').disabled = Boolean(running)
  $('protocol-base-url').disabled = Boolean(draft.existing?.builtIn || running)
  $('provider-key').readOnly = Boolean(draft.existing?.builtIn || running)
  $('save-provider').disabled = Boolean(running)
  $('remove-provider-from-editor').disabled = Boolean(
    running || (draft.existing && providerInUse(draft.existing.id))
  )
  const progress = $('provider-test-progress')
  progress.hidden = !running
  if (running) {
    progress.setAttribute('aria-valuenow', String(running.completed))
    progress.setAttribute('aria-valuemax', String(running.total))
    progress.firstElementChild.style.transform = `scaleX(${running.completed / running.total})`
  }
  list.dataset.empty = String(!items.length)
  if (!items.length) {
    $('provider-models').append(
      node('p', '尚无模型。获取供应商模型列表，或手填模型 ID 后启用协议。')
    )
  }
  for (const item of items) {
    const row = node('div', '', 'row provider-model')
    row.dataset.model = item.id
    const info = node('div')
    const heading = node('div', '', 'model-heading')
    heading.append(node('strong', item.id))
    info.append(heading)
    const associations = node('div', '', 'protocol-options')
    associations.setAttribute('role', 'group')
    associations.setAttribute('aria-label', `${item.id} 的协议`)
    for (const entry of draft.entries) {
      const source = item.sources.find((item) => item.entry === entry)?.model
      const enabled = source !== undefined && source.enabled !== false
      const configured = Boolean(normalizedUrl(entry.url))
      const result = draft.testResults.get(item.id)?.get(entry.protocol)
      const check = result?.message ?? source?.check ?? ''
      const status = result?.kind ?? (check === '模型已响应' ? 'success' : check ? 'failure' : '')
      const response = !configured
        ? entry.url.trim()
          ? 'Base URL 无效'
          : 'Base URL 未配置'
        : status === 'success'
          ? '模型已响应'
          : status === 'failure'
            ? check
            : '尚未测试'
      const text = protocols[entry.protocol]
      const badge = button(
        text,
        () => {
          if (source) {
            source.enabled = !enabled
          } else {
            entry.models.push({ id: item.id, source: '手动启用', check: '', enabled: true })
          }
          showMessage($('provider-error'), '')
          renderProviderModels()
          $(`model-badge-${entry.protocol}-${items.indexOf(item)}`)?.focus()
        },
        'secondary'
      )
      badge.className = 'protocol-badge'
      badge.id = `model-badge-${entry.protocol}-${items.indexOf(item)}`
      badge.dataset.modelProtocol = entry.protocol
      badge.dataset.enabled = String(enabled)
      badge.dataset.test = status
      badge.setAttribute('aria-pressed', String(enabled))
      badge.setAttribute(
        'aria-label',
        `${protocols[entry.protocol]}，${enabled ? '已启用' : '未启用'}，${response}`
      )
      const dot = node('span', '', 'protocol-status-dot')
      dot.dataset.status = configured ? status || 'unknown' : 'unconfigured'
      dot.setAttribute('aria-hidden', 'true')
      badge.prepend(dot)
      badge.disabled = !configured || Boolean(running?.targets.has(item.id))
      const tooltip = node(
        'span',
        `${protocols[entry.protocol]}\n${response}\n${enabled ? '已启用' : '未启用'}\n来源：${source?.source ?? '尚未记录'}${entry.url.trim() ? `\n地址：${entry.url}` : ''}`,
        'protocol-tooltip'
      )
      tooltip.id = `protocol-tooltip-${entry.protocol}-${items.indexOf(item)}`
      tooltip.setAttribute('role', 'tooltip')
      tooltip.hidden = true
      badge.setAttribute('aria-describedby', tooltip.id)
      const wrapper = node('span', '', 'protocol-badge-wrap')
      if (!configured) {
        wrapper.tabIndex = 0
        wrapper.setAttribute('role', 'group')
        wrapper.setAttribute('aria-label', `${protocols[entry.protocol]}，${response}`)
        wrapper.setAttribute('aria-describedby', tooltip.id)
      }
      wrapper.append(badge, tooltip)
      wrapper.addEventListener('pointerenter', () => showProtocolTooltip(wrapper, tooltip))
      wrapper.addEventListener('pointerleave', () => {
        tooltip.hidden = true
      })
      wrapper.addEventListener('focusin', (event) => {
        if (event.target.matches(':focus-visible')) {
          showProtocolTooltip(wrapper, tooltip)
        }
      })
      wrapper.addEventListener('focusout', () => {
        tooltip.hidden = true
      })
      wrapper.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          tooltip.hidden = true
        }
      })
      associations.append(wrapper)
    }
    info.append(associations)
    const actions = node('div', '', 'actions')
    const testingModel = running?.singleModel === item.id
    const text = testingModel ? '停止测试' : '测试模型'
    const test = button(text, () => {
      toggleModelTest(item.id)
      $(`test-model-${items.indexOf(item)}`)?.focus()
    })
    test.id = `test-model-${items.indexOf(item)}`
    test.disabled =
      !testingModel && Boolean(running || !draft.entries.some((entry) => normalizedUrl(entry.url)))
    test.setAttribute('aria-label', `${text} ${item.id}`)
    const remove = button(
      '移除模型',
      () => {
        draft.entries.forEach((entry) => {
          entry.models = entry.models.filter((model) => model.id !== item.id)
        })
        draft.modelIds = draft.modelIds.filter((id) => id !== item.id)
        draft.testResults.delete(item.id)
        showMessage($('provider-error'), '')
        renderProviderModels()
      },
      'secondary'
    )
    remove.setAttribute('aria-label', `移除模型 ${item.id}`)
    remove.disabled = Boolean(running?.targets.has(item.id))
    actions.append(test, remove)
    heading.append(actions)
    row.append(info)
    list.append(row)
  }
  list.scrollTop = scroll
  if (focused) {
    $(focused)?.focus({ preventScroll: true })
  }
}

function fetchSupplierModels() {
  if (activeModelTest) {
    return
  }
  const configured = draft.entries.filter((entry) => normalizedUrl(entry.url))
  if (!configured.length) {
    showMessage($('provider-error'), '先填写至少一种协议的有效 Base URL，再获取模型。')
    return
  }
  const failures = []
  const definition = builtInDefinitions.find(({ id }) => id === draft.existing?.id)
  configured.forEach((entry, index) => {
    const failed =
      $('fault').value === 'models' || ($('fault').value === 'partial-models' && index > 0)
    if (failed) {
      failures.push(protocols[entry.protocol])
    } else {
      const models = definition
        ? fixtureBuiltInModels(definition, entry.protocol)
        : [{ id: demoIds[entry.protocol], source: '获取', check: '', enabled: false }]
      for (const model of models) {
        if (!draft.modelIds.includes(model.id)) {
          draft.modelIds.push(model.id)
        }
        if (!entry.models.some(({ id }) => id === model.id)) {
          entry.models.push({ ...model, enabled: false })
        }
      }
    }
  })
  if (failures.length) {
    notify(`未能获取模型列表：${failures.join('、')}。可重试或手填模型 ID。`)
  }
  renderProviderModels()
}

function demoBuiltInKey(id) {
  return id === 'ai-pdu-coding' ? 'sk-ax-p35G-demo-only-JsDw' : 'sk-ax-GTS1-demo-only-Gts2'
}

function maskedProviderKey(key) {
  const scheme = key.match(/^sk-(?:[^-]+-)?/i)?.[0] ?? ''
  const body = key.slice(scheme.length)
  const prefix = body ? scheme : ''
  const head = body.length >= 12 ? body.slice(0, 4) : ''
  const tail = body.length >= 12 ? body.slice(-4) : ''
  const hiddenCount = !body ? key.length : body.length - head.length - tail.length
  const value = node('span', '', 'provider-key-mask provider-key-text')
  value.setAttribute('role', 'img')
  value.setAttribute(
    'aria-label',
    `脱敏密钥 ${prefix}${head}，已隐藏 ${hiddenCount} 个字符${tail ? `，末尾 ${tail}` : ''}`
  )
  const mosaic = node('span', '', 'provider-key-mosaic')
  mosaic.dataset.hiddenCount = String(hiddenCount)
  mosaic.style.inlineSize = `${hiddenCount}ch`
  mosaic.setAttribute('aria-hidden', 'true')
  value.append(
    node('span', `${prefix}${head}`, 'provider-key-prefix'),
    mosaic,
    node('span', tail, 'provider-key-tail')
  )
  return value
}

function providerKeyVisibility(visible) {
  const input = $('provider-key')
  const overlay = $('provider-key-mask')
  const eye = $('toggle-provider-key')
  const builtIn = draft?.existing?.builtIn
  const value = builtIn ? draft.builtInKey : input.value
  const masked = builtIn
    ? draft.existing.credential === 'ready' && !visible
      ? demoBuiltInKey(draft.existing.id)
      : ''
    : !visible && (document.activeElement !== input || activeModelTest)
      ? value
      : ''
  if (builtIn) {
    input.value = visible ? value : ''
  }
  input.type = builtIn || visible ? 'text' : 'password'
  input.placeholder = builtIn
    ? credentialLabels[draft.existing.credential]
    : '留空则由智能体自行管理认证'
  input.toggleAttribute('data-mosaic', Boolean(masked))
  overlay.hidden = !masked
  overlay.replaceChildren(...(masked ? [maskedProviderKey(masked)] : []))
  if (masked) {
    input.setAttribute('aria-describedby', overlay.id)
  } else {
    input.removeAttribute('aria-describedby')
  }
  eye.disabled = !value
  eye.setAttribute('aria-pressed', String(visible))
  eye.setAttribute('aria-label', visible ? '隐藏 API 密钥' : '显示 API 密钥')
  eye.querySelector('.eye-slash').toggleAttribute('hidden', !visible)
}

function providerKeyIsVisible() {
  return $('toggle-provider-key').getAttribute('aria-pressed') === 'true'
}

function readDemoGtsKey(delay, shouldRestoreFocus = false) {
  const request = Symbol()
  pendingGtsRead = request
  renderProviders()
  setTimeout(() => {
    if (pendingGtsRead !== request) {
      return
    }
    pendingGtsRead = undefined
    if (['axodendron-key-slow', 'axodendron-key'].includes($('fault').value)) {
      const restoreFocus = shouldRestoreFocus && document.activeElement === document.body
      $('fault').value = ''
      renderProviders()
      if (restoreFocus) {
        $('edit-provider-gts-agent')?.focus()
      }
    }
  }, delay)
}

function openEditor(existing = null) {
  const previous = existing ? structuredClone(existing.entries) : []
  const entries = Object.keys(protocols).map(
    (protocol) =>
      previous.find((entry) => entry.protocol === protocol) ?? { ...endpoint(), protocol }
  )
  for (const model of existing?.catalog ?? []) {
    for (const source of model.protocols) {
      const entry = entries.find((item) => item.protocol === source.protocol)
      if (!entry.models.some((item) => item.id === model.id)) {
        entry.models.push({
          id: model.id,
          source: source.source,
          check: source.check,
          enabled: source.enabled ?? true
        })
      }
    }
  }
  const modelIds = [
    ...new Set([
      ...(existing?.catalog ?? []).map((model) => model.id),
      ...entries.flatMap((entry) => entry.models.map((model) => model.id))
    ])
  ]
  draft = {
    existing,
    builtInKey:
      existing?.builtIn && existing.credential === 'ready' ? demoBuiltInKey(existing.id) : '',
    entries,
    modelIds,
    testResults: new Map(),
    activeProtocol: previous[0]?.protocol ?? 'anthropic'
  }
  $('provider-form-title').textContent = existing ? '编辑模型提供商' : '添加模型提供商'
  $('provider-name').value = existing?.name ?? ''
  $('provider-key').value = existing?.builtIn ? '' : (existing?.demoKey ?? '')
  $('provider-key').readOnly = Boolean(existing?.builtIn)
  const remove = $('remove-provider-from-editor')
  remove.hidden = !existing
  remove.disabled = Boolean(existing && providerInUse(existing.id))
  remove.title = remove.disabled ? '先解除智能体接入或更换提供商' : ''
  providerKeyVisibility(false)
  for (const control of ['provider-name', 'protocol-base-url']) {
    $(control).disabled = Boolean(existing?.builtIn)
  }
  $('provider-editor').showModal()
  renderProviders()
  showMessage($('provider-error'), '')
  renderProtocolTabs()
  renderProviderModels()
  $('manual-model').value = ''
  $(existing?.builtIn ? 'provider-form-title' : 'provider-name').focus()
}

function closeEditor(focus = true) {
  stopModelTest(false)
  const previous = draft?.existing?.id
  draft = null
  $('provider-key').value = ''
  providerKeyVisibility(false)
  $('provider-editor').close()
  renderProviders()
  if (focus) {
    ;(previous ? $(`edit-provider-${previous}`) : $('add-provider'))?.focus()
  }
}

function providerMetadata(provider) {
  const enabledModels = new Set()
  const enabledProtocols = new Set()
  for (const entry of provider.entries) {
    if (!normalizedUrl(entry.url)) {
      continue
    }
    for (const model of entry.models) {
      if (model.enabled !== false) {
        enabledModels.add(model.id)
        enabledProtocols.add(entry.protocol)
      }
    }
  }
  const metadata = node('small')
  const key = provider.builtIn
    ? provider.credential === 'ready'
      ? demoBuiltInKey(provider.id)
      : ''
    : provider.demoKey
  const keyStatus = provider.builtIn ? credentialLabels[provider.credential] : '不托管密钥'
  const counts = ` · ${enabledProtocols.size} 个协议 · ${enabledModels.size} 个模型`
  if (key) {
    metadata.className = 'provider-key-summary'
    metadata.append(maskedProviderKey(key), node('span', counts))
  } else {
    metadata.textContent = keyStatus + counts
  }
  return metadata
}

function providerInUse(id) {
  return agents.some((agent) => activeConnection(agent.id)?.providerId === id)
}

function openProviderMenu(event, provider, anchor) {
  if (anchor.disabled) {
    return
  }
  event.preventDefault()
  const bounds = anchor.getBoundingClientRect()
  const menu = $('provider-menu')
  const readKey = $('menu-read-provider-key')
  const edit = $('menu-edit-provider')
  const remove = $('menu-delete-provider')
  readKey.hidden = !provider.builtIn
  readKey.onclick = () => {
    menu.hidePopover()
    const request = Symbol()
    pendingManualKeys.set(provider.id, request)
    renderProviders()
    setTimeout(() => {
      if (pendingManualKeys.get(provider.id) !== request) {
        return
      }
      pendingManualKeys.delete(provider.id)
      renderProviders()
      $(`edit-provider-${provider.id}`)?.focus()
    }, 650)
  }
  menu.style.left = `${Math.min(event.clientX || bounds.left, innerWidth - 170)}px`
  menu.style.top = `${Math.min(event.clientY || bounds.bottom, innerHeight - (provider.builtIn ? 112 : 84))}px`
  edit.onclick = () => {
    menu.hidePopover()
    openEditor(provider)
  }
  remove.disabled = providerInUse(provider.id)
  $('menu-delete-label').textContent = remove.disabled ? '删除（仍被智能体使用）' : '删除'
  remove.onclick = () => {
    menu.hidePopover()
    openConfirm({ type: 'delete', provider })
  }
  menu.showPopover()
  ;(provider.builtIn ? readKey : edit).focus()
}

function skeleton(label) {
  const placeholder = node('div', '', 'read-skeleton')
  placeholder.setAttribute('role', 'status')
  placeholder.setAttribute('aria-label', label)
  placeholder.append(node('span'), node('span'))
  return placeholder
}

function renderProviders() {
  const loading = $('fault').value === 'provider-loading'
  const readFailed = $('fault').value === 'provider-read'
  $('provider-read-recovery').hidden = !readFailed
  $('provider-results-stale').hidden = !providers.length
  updateAddProviderSelect()
  if (readFailed || loading) {
    $('add-provider').disabled = true
  }
  $('providers').replaceChildren()
  if (loading) {
    $('providers').append(skeleton('正在读取本机模型提供商'))
    return
  }
  if (!providers.length) {
    const empty = node('div', '', 'row')
    empty.append(node('p', '还没有模型供应商。点「+」添加。'))
    $('providers').append(empty)
  }
  for (const provider of listedProviders()) {
    const row = node('div', '', 'row prototype-provider-row')
    const main = node('span')
    const uses = agents.filter((agent) => activeConnection(agent.id)?.providerId === provider.id)
    main.append(node('strong', provider.name), providerMetadata(provider))
    const actions = node('div', '', 'actions')
    const edit = button('', () => openEditor(provider), 'ghost')
    edit.className = 'prototype-provider-hit'
    edit.id = `edit-provider-${provider.id}`
    edit.setAttribute('aria-label', `编辑 ${provider.name}`)
    edit.disabled = readFailed || ['pending', 'failed'].includes(provider.credential)
    if (provider.credential === 'failed' && !readFailed) {
      const retry = button('重试', () => readDemoGtsKey(600, true))
      retry.setAttribute('aria-label', `重新读取 ${provider.name} 的 API 密钥`)
      actions.append(retry)
    }
    row.oncontextmenu = (event) => openProviderMenu(event, provider, edit)
    edit.onkeydown = (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        openProviderMenu(event, provider, edit)
      }
    }
    if (uses.length) {
      for (const agent of uses) {
        const shortcut = button(
          '',
          () => {
            expanded = agent.id
            returnAgent = expanded
            go('agents')
          },
          'ghost'
        )
        shortcut.classList.add('agent-shortcut')
        shortcut.setAttribute('aria-label', `查看 ${agent.name} 接入`)
        const icon = node('span')
        if (agent.id === 'claude') {
          icon.innerHTML =
            '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#D97757" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>'
        } else if (agent.id === 'oc1' || agent.id === 'oc2') {
          icon.innerHTML =
            '<svg width="16" height="16" viewBox="0 0 512 512" aria-hidden="true"><path d="M320 224V352H192V224H320Z" fill="currentColor" fill-opacity="0.28"/><path fill-rule="evenodd" d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z" fill="currentColor"/></svg>'
        } else {
          const image = node('img')
          image.alt = ''
          image.src = '../../../src/shared/agent-icons/dsh.png'
          image.width = image.height = 16
          icon.append(image)
        }
        shortcut.append(icon, node('span', `查看 ${agent.name} 接入`, 'tip'))
        actions.append(shortcut)
      }
    }
    const identity = node('span', '', 'provider-identity')
    identity.append(providerIcon(provider.builtIn), main)
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    chevron.setAttribute('aria-hidden', 'true')
    chevron.setAttribute('width', '16')
    chevron.setAttribute('height', '16')
    chevron.setAttribute('viewBox', '0 0 24 24')
    chevron.innerHTML =
      '<path d="m9 18 6-6-6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />'
    edit.append(identity, chevron)
    row.append(edit, actions)
    $('providers').append(row)
  }
}

function connectionKey(id) {
  return id === 'oc1' || id === 'oc2' ? 'opencode' : id
}

function activeConnection(id) {
  return connections[connectionKey(id)]
}

function nativeDocument(agent) {
  const key = connectionKey(agent.id)
  nativeDocuments[key] ??= window.amcPreview.original(agent.id)
  return nativeDocuments[key]
}

function renderConfigDiff(context) {
  const { agent, type } = context
  $('diff-preview').hidden = !agent
  if (!agent) {
    return
  }
  const before = nativeDocument(agent)
  const active = activeConnection(agent.id)
  const restore = active?.restoreDocument ?? before
  const base = active
    ? window.amcPreview.restoreConnection(before, restore, agent.id, active)
    : before
  const after =
    type === 'remove'
      ? base
      : window.amcPreview.apply(
          base,
          agent.id,
          context.provider,
          context.choice,
          context.mappings ?? {},
          restore
        )
  context.afterDocument = after
  context.restoreDocument = structuredClone(restore)
  $('diff-scope').textContent = configPath(agent)
  const rows = window.amcPreview.diff(before, after)
  $('config-diff').replaceChildren(
    ...rows.map((line) => {
      const row = node('div', '', `diff-row diff-${line.kind}`)
      row.append(
        node('span', String(line.old ?? ''), 'diff-number'),
        node('span', String(line.next ?? ''), 'diff-number'),
        node(
          'code',
          `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '} ${line.text}`,
          'diff-text'
        )
      )
      return row
    })
  )
}

function configPath(agent) {
  return (
    activeConnection(agent.id)?.path ??
    ($('scenario').value === 'json-only' && connectionKey(agent.id) === 'opencode'
      ? '~/.config/opencode/opencode.json'
      : agent.path)
  )
}

function installationIssue() {
  return $('fault').value === 'not-installed'
    ? '未找到本机 CLI。安装后重新检测，当前不能保存接入。'
    : $('fault').value === 'unknown-version'
      ? '无法识别 CLI 版本。核对安装和启动命令后重新检测，当前不能保存接入。'
      : ''
}

function renderAgents() {
  const list = $('agent-list')
  list.replaceChildren()
  for (const agent of agents) {
    const row = node('details', '', 'agent')
    row.dataset.agent = agent.id
    const summary = node('summary', agent.name)
    const meta = node('span', agent.cmd, 'agent-meta')
    summary.append(meta)
    row.append(summary)
    row.open = expanded === agent.id
    summary.addEventListener('click', (event) => {
      event.preventDefault()
      expanded = row.open ? '' : agent.id
      renderAgents()
      document.querySelector(`[data-agent="${agent.id}"] > summary`).focus()
    })
    const panel = node('div', '', 'agent-panel')
    const heading = node('div', '', 'model-heading')
    const active = activeConnection(agent.id)
    const installed = installationIssue()
    const unavailable = Boolean(installed) || $('fault').value === 'unreadable'
    const connectionSwitch = button('', () => {
      if (active) {
        openConfirm({ type: 'remove', agent })
      }
    })
    connectionSwitch.className = 'connection-switch'
    connectionSwitch.setAttribute('role', 'switch')
    connectionSwitch.setAttribute('aria-label', '模型接入')
    connectionSwitch.setAttribute('aria-checked', String(Boolean(active)))
    connectionSwitch.append(node('span', '', 'connection-switch-thumb'))
    connectionSwitch.disabled = unavailable || !active
    const headingActions = node('div', '', 'actions')
    headingActions.append(connectionSwitch)
    heading.append(node('h3', '模型接入'), headingActions)
    panel.append(heading)
    if ($('fault').value === 'connection-loading') {
      connectionSwitch.hidden = true
      panel.append(skeleton('正在读取模型接入'))
      row.append(panel)
      list.append(row)
      continue
    }
    panel.append(node('span', configPath(agent), 'agent-meta'))
    const compatible = listedProviders().filter((p) => compatibleChoices(p, agent).length)
    if (compatible.length) {
      addAgentPicker(panel, compatible, agent, active, unavailable, connectionSwitch)
    }
    row.append(panel)
    list.append(row)
  }
  const codex = node('div', '', 'row')
  codex.append(node('strong', 'Codex'), node('p', '沿用原有设置'))
  list.append(codex)
}

function compatibleChoices(provider, agent) {
  return provider.entries.flatMap((entry) =>
    agent.protocols.includes(entry.protocol) && normalizedUrl(entry.url)
      ? entry.models
          .filter((model) => model.enabled !== false)
          .map(({ id }) => ({
            model: id,
            url: entry.url,
            protocol: entry.protocol,
            endpointId: entry.id
          }))
      : []
  )
}

function modelOption(value, name, protocol) {
  const option = new Option('', value)
  option.append(node('span', name))
  if (protocol) {
    option.append(' ', node('span', protocols[protocol], 'model-option-badge'))
  }
  return option
}

function addAgentPicker(panel, compatible, agent, active, unavailable, connectionSwitch) {
  const key = connectionKey(agent.id)
  const state = (agentDrafts[key] ??= {
    providerId: active?.providerId ?? '',
    model: active?.model,
    endpointId: active?.endpointId,
    mappings: structuredClone(active?.mappings ?? {}),
    detailsOpen: false
  })
  for (const field of window.amcPreview.fields(agent.id)) {
    state.mappings[field.id] ||= '$default'
  }
  const fields = node('div', '', 'fields')
  const providerPick = select({})
  providerPick.classList.add('amc-provider-select')
  const placeholder = new Option('选择供应商', '')
  placeholder.disabled = true
  placeholder.hidden = true
  providerPick.add(placeholder)
  for (const provider of compatible) {
    const option = new Option('', provider.id)
    providerOption(option, provider.builtIn, provider.name)
    providerPick.add(option)
  }
  providerPick.value = compatible.some(({ id }) => id === state.providerId) ? state.providerId : ''
  const modelPick = select({})
  modelPick.classList.add('amc-provider-select')
  const details = node('details', '', 'connection-details')
  details.open = state.detailsOpen
  const summary = node('summary', '详情设置')
  const detailFields = node('div', '', 'fields')
  details.append(summary, detailFields)
  details.addEventListener('toggle', () => {
    state.detailsOpen = details.open
  })
  let choices = []
  let invalidMappings = false
  const previewApply = (automatic = false) => {
    if (unavailable || !modelPick.value || invalidMappings) {
      return
    }
    const provider = compatible.find((item) => item.id === providerPick.value)
    openConfirm({
      type: 'connect',
      agent,
      provider,
      choice: choices[+modelPick.value],
      mappings: structuredClone(state.mappings),
      automatic: automatic && Boolean(active.keyVersion) === Boolean(provider.keyVersion)
    })
  }
  if (!active) {
    connectionSwitch.onclick = () => previewApply()
  }
  const applyChange = () => {
    if (active) {
      previewApply(true)
    }
  }
  const sync = () => {
    connectionSwitch.disabled = active
      ? unavailable
      : unavailable || !modelPick.value || invalidMappings
  }
  const renderDetails = () => {
    detailFields.replaceChildren()
    const selected = modelPick.value ? choices[+modelPick.value] : null
    const ids = selected
      ? choices.filter((item) => item.endpointId === selected.endpointId).map((item) => item.model)
      : []
    invalidMappings = false
    for (const field of window.amcPreview.fields(agent.id)) {
      const value = state.mappings[field.id] ?? '$default'
      const missing = value && value !== '$default' && !ids.includes(value)
      invalidMappings ||= Boolean(missing)
      const picker = select({})
      picker.classList.add('amc-provider-select')
      picker.append(
        modelOption('$default', '跟随默认模型'),
        ...ids.map((id) => modelOption(id, id, selected.protocol))
      )
      if (missing) {
        picker.add(new Option(`${value}（当前协议不可用）`, value))
      }
      picker.value = value
      picker.dataset.mapping = field.id
      picker.addEventListener('change', () => {
        state.mappings[field.id] = picker.value
        renderDetails()
        detailFields.querySelector(`[data-mapping="${field.id}"]`)?.focus()
        sync()
        applyChange()
      })
      detailFields.append(label(field.label, picker))
    }
    if (invalidMappings) {
      details.open = true
    }
    sync()
  }
  const refresh = (resetModel = false) => {
    const provider = compatible.find((p) => p.id === providerPick.value)
    state.providerId = provider?.id ?? ''
    choices = provider ? autoFirst(compatibleChoices(provider, agent)) : []
    const match = choices.findIndex(
      (item) => !resetModel && item.model === state.model && item.endpointId === state.endpointId
    )
    modelPick.replaceChildren(
      new Option('选择默认模型', ''),
      ...choices.map((item, index) => modelOption(index, item.model, item.protocol))
    )
    modelPick.value = match !== -1 ? String(match) : resetModel && choices.length ? '0' : ''
    const selected = modelPick.value ? choices[+modelPick.value] : null
    state.model = selected?.model
    state.endpointId = selected?.endpointId
    renderDetails()
  }
  providerPick.addEventListener('change', () => {
    refresh(true)
    applyChange()
  })
  modelPick.addEventListener('change', () => {
    const selected = modelPick.value ? choices[+modelPick.value] : null
    state.model = selected?.model
    state.endpointId = selected?.endpointId
    renderDetails()
    applyChange()
  })
  refresh()
  fields.append(label('供应商', providerPick), label('默认模型', modelPick))
  panel.append(fields)
  if (window.amcPreview.fields(agent.id).length) {
    panel.append(details)
  }
}

function syncConfirmAction() {
  $('apply-confirm').disabled = !$('refresh-preview').hidden
}

function openConfirm(context) {
  confirmation = { ...context, previewFault: $('fault').value }
  const { type, agent, provider } = context
  const deleting = type === 'delete'
  $('confirm-title').textContent = deleting
    ? '删除供应商'
    : type === 'remove'
      ? `解除 ${agent.name} 的模型接入`
      : `接入 ${agent.name}`
  $('confirm-title').hidden = !deleting
  $('apply-confirm').textContent = deleting
    ? '删除供应商'
    : type === 'remove'
      ? '解除接入'
      : '确认接入'
  $('apply-confirm').className = `btn ${deleting ? 'btn-danger' : 'btn-primary'}`
  $('confirm-copy').hidden = !deleting
  $('confirm-copy').textContent = !deleting
    ? ''
    : provider.builtIn
      ? '删除本机保存的模型设置。之后可从加号重新添加，不会找回旧编辑。'
      : '删除保存的地址、模型和密钥。不会改动订阅账户。'
  $('preview').hidden = !deleting
  $('preview').replaceChildren()
  if (deleting) {
    const line = node('div')
    line.append(node('dt', '供应商'), node('dd', provider.name))
    $('preview').append(line)
  }
  renderConfigDiff(confirmation)
  $('refresh-preview').hidden = true
  if (context.automatic) {
    if (!checkPreviewRead()) {
      $('apply-confirm').onclick()
    }
    return
  }
  $('confirm').showModal()
  if (!deleting) {
    checkPreviewRead()
  } else {
    syncConfirmAction()
  }
}

function dshChoiceConflict({ agent }, fault) {
  if (agent.id !== 'dsh') {
    return ''
  }
  if (fault === 'dsh-choice-unknown') {
    return '无法确认本次改动会怎样影响 /model 保存的选择，未写入。请核对原生选择后重新读取。'
  }
  if (fault === 'dsh-saved-dependency') {
    return '本次改动会使 /model 保存的选择失效，未写入。请先在 DeepSeek Harness 改选不依赖本次接入的可用模型，然后重新读取。'
  }
  return ''
}

function checkPreviewRead() {
  const fault = $('fault').value
  const blocked = fault === 'unreadable'
  const message =
    installationIssue() ||
    (blocked
      ? '无法读回原生配置，配置状态未知。恢复访问权限后重新读取。'
      : dshChoiceConflict(confirmation, fault))
  $('diff-preview').hidden = blocked
  if (message) {
    notify(message)
  }
  $('refresh-preview').hidden = !message
  syncConfirmAction()
  return Boolean(message)
}

function reset() {
  if ($('confirm').open) {
    $('confirm').close()
  }
  $('fault').value = ''
  pendingManualKeys.clear()
  pendingGtsRead = undefined
  const keyScenario = $('scenario').value === 'provider-keys'
  if ($('axodendron-login').open) {
    $('axodendron-login').close()
  }
  if ($('axodendron-logout').open) {
    $('axodendron-logout').close()
  }
  axodendronAccount = keyScenario ? 'signed-in' : 'signed-out'
  providers = builtInDefinitions.map(defaultBuiltIn)
  connections = {}
  nativeDocuments = {}
  agentDrafts = {}
  expanded = returnAgent = ''
  nextId = 0
  nextEndpointId = 0
  closeEditor(false)
  const existingScenario = !['empty', 'built-in'].includes($('scenario').value)
  if (existingScenario) {
    const entry = {
      ...endpoint(),
      url: 'https://gateway.example.test/current',
      models: ['claude-demo', 'claude-fast-demo', 'claude-opus-demo', 'claude-fable-demo'].map(
        (id) => ({ id, source: '获取', check: '' })
      ),
      selected: 'claude-demo'
    }
    const chat = {
      ...endpoint(),
      protocol: 'chat',
      url: 'https://gateway.example.test/v1',
      models: ['team-coder', 'team-small-coder'].map((id) => ({ id, source: '手填', check: '' })),
      selected: 'team-coder'
    }
    const provider = {
      id: String(++nextId),
      name: '团队网关',
      demoKey: keyScenario ? `sk-team-1234-${'demo-only-'.repeat(9)}0987` : 'fixture-demo-key-DEMO',
      keyVersion: 2,
      entries: [entry, chat]
    }
    providers.push(provider)
    if (['existing', 'details'].includes($('scenario').value)) {
      connections.claude = {
        providerId: provider.id,
        providerName: provider.name,
        keyVersion: 1,
        endpointId: entry.id,
        url: 'https://gateway.example.test/previous',
        model: 'claude-demo',
        mappings:
          $('scenario').value === 'details'
            ? {
                haiku: 'claude-fast-demo',
                sonnet: '$default',
                opus: 'claude-opus-demo',
                fable: 'claude-fable-demo'
              }
            : {},
        protocol: 'anthropic',
        path: agents[0].path
      }
      expanded = 'claude'
    } else if (!keyScenario) {
      connections.opencode = {
        providerId: provider.id,
        providerName: provider.name,
        keyVersion: provider.keyVersion,
        endpointId: chat.id,
        url: chat.url,
        model: 'team-coder',
        protocol: 'chat',
        path: configPath(agents[1])
      }
      expanded = 'oc1'
    }
  }
  for (const agent of agents) {
    const active = activeConnection(agent.id)
    if (active && !nativeDocuments[connectionKey(agent.id)]) {
      active.restoreDocument = window.amcPreview.original(agent.id)
      const provider = providers.find((item) => item.id === active.providerId)
      nativeDocuments[connectionKey(agent.id)] = window.amcPreview.apply(
        active.restoreDocument,
        agent.id,
        { ...provider, keyVersion: active.keyVersion },
        active,
        active.mappings ?? {}
      )
    }
  }
  go(existingScenario && !keyScenario ? 'agents' : 'accounts', false)
  showMessage($('notice'), '')
}

$('nav-agents').onclick = () => go('agents')
$('nav-accounts').onclick = () => go('accounts')
$('nav-axodendron').onclick = () => go('axodendron')
$('cancel-axodendron-login').onclick = () => finishAxodendronLogin('已取消登录。')
$('axodendron-login').onkeydown = (event) => {
  if (event.key === 'Escape') {
    finishAxodendronLogin('已取消登录。')
  }
}
$('complete-axodendron-login').onclick = () => {
  if ($('fault').value === 'axodendron-login') {
    finishAxodendronLogin('未能登录建木。请重新打开建木登录页重试。')
    return
  }
  axodendronAccount = 'signed-in'
  if ($('fault').value === 'axodendron-key-slow') {
    readDemoGtsKey(4500)
  }
  if ($('fault').value === 'axodendron-expired') {
    $('fault').value = ''
  }
  finishAxodendronLogin('已登录建木。')
}
$('cancel-axodendron-logout').onclick = () => $('axodendron-logout').close()
$('complete-axodendron-logout').onclick = () => {
  axodendronAccount = 'signed-out'
  pendingGtsRead = undefined
  $('axodendron-logout').close()
  renderAxodendron()
  $('axodendron-card').querySelector('button:not([aria-disabled])')?.focus()
  notify('已退出建木。已接入的代理未改动，可到代理页解除或重新接入。')
}
$('add-provider').onchange = () => {
  const value = $('add-provider').value
  if (value === 'custom') {
    openEditor()
    return
  }
  const definition = builtInDefinitions.find(({ id }) => id === value)
  if (definition && !providers.some(({ id }) => id === value)) {
    const provider = defaultBuiltIn(definition)
    providers.unshift(provider)
    renderProviders()
    $(`edit-provider-${provider.id}`)?.focus()
    notify('供应商已添加。')
  }
}
$('protocol-base-url').oninput = () => {
  const entry = draft.entries.find((item) => item.protocol === draft.activeProtocol)
  entry.url = $('protocol-base-url').value
  showMessage($('provider-error'), '')
  for (const results of draft.testResults.values()) {
    results.delete(entry.protocol)
  }
  entry.models.forEach((model) => {
    model.check = ''
  })
  $(`protocol-tab-${entry.protocol}`).dataset.configured = String(Boolean(entry.url.trim()))
  renderProviderModels()
}
$('test-provider-models').onclick = () => toggleModelTest()
$('fetch-provider-models').onclick = fetchSupplierModels
$('add-manual-model').onclick = () => {
  const id = $('manual-model').value.trim()
  if (!id || /\p{Cc}/u.test(id)) {
    showMessage($('provider-error'), '填写有效模型 ID。')
    $('manual-model').focus()
    return
  }
  if (!draft.modelIds.includes(id)) {
    draft.modelIds.push(id)
  }
  $('manual-model').value = ''
  renderProviderModels()
}
$('manual-model').onkeydown = (event) => {
  if (event.key === 'Enter') {
    event.preventDefault()
    $('add-manual-model').click()
  }
}
$('remove-provider-from-editor').onclick = () => {
  if (draft?.existing && !providerInUse(draft.existing.id)) {
    openConfirm({ type: 'delete', provider: draft.existing })
  }
}
$('cancel-provider').onclick = () => closeEditor()
$('provider-editor').oncancel = (event) => {
  event.preventDefault()
  closeEditor()
}
window.addEventListener('blur', () => {
  if (draft?.existing?.builtIn) {
    draft.builtInKey = ''
    providerKeyVisibility(false)
  }
})
window.addEventListener('focus', () => {
  if (!draft?.existing?.builtIn || draft.builtInKey) {
    return
  }
  const { id } = draft.existing
  const credential = builtInCredential(id)
  draft.existing.credential = credential
  draft.builtInKey = credential === 'ready' ? demoBuiltInKey(id) : ''
  providerKeyVisibility(false)
})
$('toggle-provider-key').onclick = () => providerKeyVisibility(!providerKeyIsVisible())
$('provider-key').onfocus = $('provider-key').onblur = () => {
  if (draft && !draft.existing?.builtIn && !providerKeyIsVisible()) {
    providerKeyVisibility(false)
  }
}
$('provider-key').parentElement.onwheel = (event) => {
  $('provider-key-mask').scrollLeft += event.deltaX || (event.shiftKey ? event.deltaY : 0)
}
$('provider-key').onkeydown = (event) => {
  if (!draft?.existing?.builtIn || $('provider-key-mask').hidden) {
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    $('provider-key-mask').scrollLeft += event.key === 'ArrowRight' ? 32 : -32
  }
}
$('provider-key').oninput = () => {
  providerKeyVisibility(providerKeyIsVisible() && Boolean($('provider-key').value))
  draft.testResults.clear()
  draft.entries.forEach((entry) => {
    entry.models.forEach((model) => {
      model.check = ''
    })
  })
  renderProviderModels()
}
$('provider-form').onsubmit = (event) => {
  event.preventDefault()
  if (activeModelTest) {
    return
  }
  const name = $('provider-name').value.trim()
  const key = draft.existing?.builtIn ? '' : $('provider-key').value.trim()
  if (!name) {
    showMessage($('provider-error'), '填写供应商名称。')
    return
  }
  const configured = draft.entries.filter((entry) => entry.url.trim())
  if (!configured.length) {
    showMessage($('provider-error'), '至少填写一种协议的 Base URL。其他协议可留空。')
    return
  }
  const invalid = configured.find(
    (entry) => !normalizedUrl(entry.url) || (!draft.existing?.builtIn && !entry.models.length)
  )
  if (invalid) {
    draft.activeProtocol = invalid.protocol
    renderProtocolTabs()
    showMessage(
      $('provider-error'),
      `${protocols[invalid.protocol]} 需要有效 Base URL 和至少一个关联模型。`
    )
    return
  }
  if (supplierModels().some((model) => !model.sources.length)) {
    showMessage(
      $('provider-error'),
      '每个模型至少记录一种协议来源；可先测试或手动启用协议，也可移除未关联的模型。'
    )
    return
  }
  if ($('fault').value === 'storage') {
    showMessage($('provider-error'), '无法写入本机供应商记录。未保存，请检查文件访问权限后重试。')
    return
  }
  const previous = draft.existing
  const entries = configured.map(({ id, protocol, url, models, selected }) => ({
    id,
    protocol,
    url: normalizedUrl(url),
    models,
    selected
  }))
  const saved = {
    id: previous?.id ?? String(++nextId),
    name,
    builtIn: previous?.builtIn === true,
    entries,
    catalog: supplierModels().map((item) => ({
      id: item.id,
      protocols: item.sources.map(({ entry, model }) => ({
        protocol: entry.protocol,
        source: model.source,
        enabled: model.enabled !== false,
        check: model.check
      }))
    })),
    demoKey: key,
    keyVersion: key
      ? Math.max(1, (previous?.keyVersion ?? 0) + Number(key !== previous?.demoKey))
      : 0
  }
  providers = previous
    ? providers.map((provider) => (provider.id === saved.id ? saved : provider))
    : [...providers, saved]
  closeEditor(false)
  $(`edit-provider-${saved.id}`).focus()
  notify('供应商已保存。到「代理」应用配置。')
}

$('cancel-confirm').onclick = () => $('confirm').close()
$('refresh-preview').onclick = () => {
  confirmation.previewFault = $('fault').value
  if ($('fault').value === 'conflict') {
    notify('外部修改仍存在。保留现有文件；处理冲突后再回来重试。')
    return
  }
  if ($('fault').value === 'transient-conflict') {
    $('fault').value = ''
    const context = confirmation
    $('confirm').close()
    openConfirm(context)
    return
  }
  renderConfigDiff(confirmation)
  checkPreviewRead()
}
$('apply-confirm').onclick = () => {
  if ($('apply-confirm').disabled) {
    return
  }
  const { type, provider, agent, choice } = confirmation
  if (agent && confirmation.previewFault !== $('fault').value) {
    notify('检测来源已变化，本次预览已失效。重新读取并确认。')
    $('refresh-preview').hidden = false
    syncConfirmAction()
    return
  }
  if (agent && checkPreviewRead()) {
    $('refresh-preview').focus()
    return
  }
  if (type !== 'delete' && ['conflict', 'transient-conflict'].includes($('fault').value)) {
    notify(`${configPath(agent)} 的「${agent.field}」被外部修改，未写入。`)
    $('refresh-preview').hidden = false
    syncConfirmAction()
    $('refresh-preview').focus()
    return
  }
  if (type !== 'delete' && $('fault').value === 'write') {
    notify('未能写入原生配置。现有接入未更改，可取消并重试。')
    return
  }
  if (agent && confirmation.afterDocument) {
    nativeDocuments[connectionKey(agent.id)] = structuredClone(confirmation.afterDocument)
    if (!confirmation.automatic) {
      delete agentDrafts[connectionKey(agent.id)]
    }
  }
  if (type === 'connect') {
    connections[connectionKey(agent.id)] = {
      ...choice,
      mappings: structuredClone(confirmation.mappings ?? {}),
      restoreDocument: structuredClone(confirmation.restoreDocument),
      path: configPath(agent),
      providerId: provider.id,
      providerName: provider.name,
      keyVersion: provider.keyVersion
    }
  } else if (type === 'remove') {
    delete connections[connectionKey(agent.id)]
  } else {
    providers = providers.filter((p) => p.id !== provider.id)
  }
  $('confirm').close()
  if (type === 'delete' && draft?.existing?.id === provider.id) {
    closeEditor(false)
  }
  renderProviders()
  if (agent) {
    renderAgents()
    document.querySelector(`[data-agent="${agent.id}"] > summary`).focus()
  } else {
    $('add-provider').focus()
  }
  notify(type === 'connect' ? '已接入' : type === 'remove' ? '已解除接入' : '供应商已删除。')
}
$('theme').onclick = () => {
  const dark = document.documentElement.classList.toggle('dark')
  $('theme').setAttribute('aria-pressed', String(dark))
  $('theme').textContent = dark ? '切换浅色' : '切换深色'
}
$('retry-provider-read').onclick = () => {
  const retry = $('retry-provider-read')
  retry.disabled = true
  notify('正在读取本机模型提供商…', 0)
  setTimeout(() => {
    retry.disabled = false
    renderProviders()
    notify($('fault').value === 'provider-read' ? '无法读取本机模型提供商，请重新读取。' : '')
  }, 450)
}
$('fault').onchange = () => {
  pendingGtsRead = undefined
  if ($('fault').value === 'axodendron-key-slow' && axodendronAccount === 'signed-in') {
    readDemoGtsKey(4500)
  }
  if ($('fault').value === 'provider-read' && !$('accounts').hidden) {
    notify('无法读取本机模型提供商，请重新读取。')
  }
  if ($('fault').value === 'axodendron-expired' && axodendronAccount === 'signed-in') {
    axodendronAccount = 'expired'
    if (!$('axodendron').hidden) {
      notify('建木登录已过期，请重新登录。')
    }
  }
  if (!$('axodendron').hidden) {
    renderAxodendron()
  }
  renderProviders()
  renderAgents()
  if ($('confirm').open && confirmation?.agent) {
    notify('检测来源已变化，本次预览已失效。重新读取并确认。')
    $('refresh-preview').hidden = false
    syncConfirmAction()
  }
}
window.addEventListener('scroll', repositionProtocolTooltips, true)
window.addEventListener('resize', hideProtocolTooltips)
$('refresh-agents').onclick = () => renderAgents()
$('scenario').onchange = reset
$('reset').onclick = reset
reset()
