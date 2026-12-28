'use strict'

// Shared with prototype.js through the global lexical scope of classic scripts.
let axodendronAccount = 'signed-out'

window.amcBuiltIns = (() => {
  const builtInDefinitions = [
    { id: 'ai-pdu-coding', name: 'AI PDU Coding', route: 'internal', suffix: 'coding' },
    { id: 'gts-agent', name: 'GTS 专业智能体', route: 'gtsllm_agent', suffix: 'agent' }
  ]

  const credentialLabels = {
    'signed-out': '登录建木可自动获取密钥',
    expired: '建木登录已过期',
    unassigned: '当前账号未分配密钥',
    pending: '正在读取 API 密钥…',
    failed: '无法获取密钥',
    ready: 'API 密钥不可用'
  }

  function autoFirst(models) {
    const isAuto = ({ id, model }) => /^auto/i.test(id ?? model)
    return [...models.filter(isAuto), ...models.filter((item) => !isAuto(item))]
  }

  function builtInCredential(id) {
    if ($('fault').value === 'axodendron-unavailable') {
      return 'failed'
    }
    if (pendingManualKeys.has(id)) {
      return 'pending'
    }
    if (axodendronAccount !== 'signed-in') {
      return axodendronAccount === 'expired' ? 'expired' : 'signed-out'
    }
    if (id === 'gts-agent' && pendingGtsRead) {
      return 'pending'
    }
    if (id === 'gts-agent' && $('fault').value === 'axodendron-no-slot') {
      return 'unassigned'
    }
    if (id === 'gts-agent' && $('fault').value === 'axodendron-key') {
      return 'failed'
    }
    return 'ready'
  }

  function fixtureBuiltInModels(definition, protocol) {
    const { suffix } = definition
    const ids = [
      `${suffix}-standard-demo`,
      `Auto-${suffix}-demo`,
      `${suffix}-long-demo`,
      `auto-${suffix}-fast-demo`
    ]
    return autoFirst(
      ids
        .slice(0, protocol === 'anthropic' ? 3 : 4)
        .map((id) => ({ id, source: '获取', check: '', enabled: true }))
    )
  }

  function defaultBuiltIn(definition) {
    const { id, name, route } = definition
    const base = `https://api.maas.gts.huawei.com/${route}`
    const failed = $('fault').value
    const entries = [
      { id: `${id}-chat`, protocol: 'chat', url: `${base}/v1` },
      { id: `${id}-responses`, protocol: 'responses', url: `${base}/v1` },
      { id: `${id}-anthropic`, protocol: 'anthropic', url: base }
    ].map((entry, index) => ({
      ...entry,
      models:
        failed === 'models' || (failed === 'partial-models' && index > 0)
          ? []
          : fixtureBuiltInModels(definition, entry.protocol)
    }))
    return { id, name, entries, builtIn: true }
  }

  function listedProviders() {
    return providers.map((provider) => {
      if (!provider.builtIn) {
        return provider
      }
      const credential = builtInCredential(provider.id)
      return { ...provider, credential, keyVersion: credential === 'ready' ? 1 : 0 }
    })
  }

  function providerIcon(builtIn) {
    const icon = node('span', '', 'provider-icon')
    icon.setAttribute('aria-hidden', 'true')
    if (builtIn) {
      const image = node('img')
      image.src = '../../../src/renderer/src/workbench/agent-model-connection/maas-mark.svg'
      image.alt = ''
      image.width = image.height = 24
      icon.append(image)
    } else {
      icon.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>'
    }
    return icon
  }

  function providerOption(option, builtIn, label) {
    option.append(providerIcon(builtIn), node('span', label))
  }

  function updateAddProviderSelect() {
    const select = $('add-provider')
    const group = $('add-built-ins')
    const missing = builtInDefinitions.filter(
      ({ id }) => !providers.some((provider) => provider.id === id)
    )
    group.replaceChildren()
    for (const { id, name } of missing) {
      const option = new Option('', id)
      providerOption(option, true, name)
      group.append(option)
    }
    group.hidden = missing.length === 0
    select.disabled = draft !== null
    select.value = ''
  }

  function accountIcon() {
    const icon = node('span', '', 'axodendron-icon')
    icon.setAttribute('aria-hidden', 'true')
    icon.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-8 9-4.5-1.5-8-4-8-9V5l8-3 8 3z"/><path d="m9 12 2 2 4-4"/></svg>'
    return icon
  }

  function showAxodendronLogin() {
    $('axodendron-login').show()
    notify('等待建木确认登录… 请在建木官方页面完成登录。', 0)
    renderAxodendron()
    $('complete-axodendron-login').focus()
  }

  function finishAxodendronLogin(message) {
    $('axodendron-login').close()
    renderAxodendron()
    $('axodendron-card').querySelector('button:not([aria-disabled])')?.focus()
    notify(message)
  }

  function renderAxodendron() {
    const card = $('axodendron-card')
    const unconfirmed = $('fault').value === 'axodendron-unavailable'
    const signedIn = axodendronAccount === 'signed-in' && !unconfirmed
    card.classList.toggle('group', !signedIn)
    card.classList.toggle('axodendron-signed-in', signedIn)
    card.replaceChildren()
    if (signedIn) {
      const identity = node('div', '', 'group axodendron-identity')
      const avatar = node('span', '演', 'axodendron-avatar')
      avatar.setAttribute('aria-hidden', 'true')
      identity.append(
        avatar,
        node('strong', '演示用户'),
        node('span', '✓ 已登录', 'axodendron-signed-in-badge'),
        button('退出登录', () => $('axodendron-logout').showModal(), 'ghost')
      )
      const shortcut = button('', () => $('axodendron-home').showModal(), 'ghost')
      shortcut.className = 'group axodendron-shortcut'
      const icon = node('span', '', 'axodendron-icon')
      icon.setAttribute('aria-hidden', 'true')
      icon.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/></svg>'
      const copy = node('span', '', 'axodendron-shortcut-copy')
      copy.append(
        node('strong', '打开建木首页'),
        node('span', 'ai.maas.gts.huawei.com · 在内置浏览器中使用此建木会话打开')
      )
      const arrow = node('span', '↗')
      arrow.setAttribute('aria-hidden', 'true')
      shortcut.append(icon, copy, arrow)
      card.append(identity, shortcut)
      return
    }

    card.append(
      accountIcon(),
      node('h3', unconfirmed ? '建木登录暂未确认' : '登录建木'),
      node('p', '登录建木以获取内置模型供应商的个人密钥。')
    )
    const actions = node('div', '', 'actions')
    const reuse = node('button', '从系统浏览器复用登录', 'btn btn-primary axodendron-reuse')
    reuse.type = 'button'
    reuse.setAttribute('aria-label', reuse.textContent)
    reuse.setAttribute('aria-disabled', 'true')
    reuse.setAttribute('aria-describedby', 'axodendron-reuse-reason')
    const reason = node('span', '建木暂不支持从系统浏览器复用登录。请使用建木官方登录页。', 'tip')
    reason.id = 'axodendron-reuse-reason'
    reason.setAttribute('role', 'tooltip')
    reuse.append(reason)
    actions.append(
      reuse,
      $('axodendron-login').open
        ? button('取消登录', () => finishAxodendronLogin('已取消登录。'), 'ghost')
        : button('打开建木登录页', showAxodendronLogin, 'ghost')
    )
    if (unconfirmed) {
      actions.append(
        button('重试', () => {
          $('fault').value = ''
          axodendronAccount = 'signed-in'
          renderAxodendron()
        })
      )
    }
    card.append(actions)
  }

  return {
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
  }
})()
