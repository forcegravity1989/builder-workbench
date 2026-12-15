'use strict'

// Lucide paths used by the current Workbench toolbar.
const icons = {
  LayoutGrid:
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  LayoutDashboard:
    '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  ListTodo:
    '<path d="M13 5h8M13 12h8M13 19h8M3 19l2 2 4-4"/><rect x="3" y="4" width="6" height="6" rx="1"/>',
  CircleHelp:
    '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3m.08 4h.01"/>',
  RefreshCw:
    '<path d="M3 12a9 9 0 0 1 15.74-5.96L21 8m0-5v5h-5m5 4a9 9 0 0 1-15.74 5.96L3 16m5 0H3v5"/>',
  UsersRound:
    '<path d="M18 21a8 8 0 0 0-16 0m20 0c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3"/><circle cx="10" cy="8" r="5"/>',
  Plus: '<path d="M5 12h14M12 5v14"/>',
  X: '<path d="m18 6-12 12M6 6l12 12"/>',
  Pencil: '<path d="m16 3 5 5M4 20l4-.9L21 6a2.1 2.1 0 0 0-3-3L5 16l-1 4Z"/>',
  Folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  Edit: '<path d="M12 20H4V4h11m0 12 6-6-3-3-6 6-1 4z"/>',
  Dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  Sliders:
    '<path d="M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="10" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>'
}
const svg = (name) =>
  `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`
const $ = (selector, root = document) => root.querySelector(selector)
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]
const signedInMember = '林晗'
const storageKey = 'workbench-multi-team-registrations'
const groups = [
  {
    id: '310041',
    space: '92048131',
    name: 'Workbench 研发群',
    count: 26,
    leader: '周雨',
    people: ['周雨', '林晗'],
    localProjects: ['Dev Portal']
  },
  {
    id: '310067',
    space: '92048149',
    name: '交付工具协作群',
    count: 18,
    leader: '陈岚',
    people: ['陈岚', '周雨', '林晗'],
    localProjects: []
  },
  {
    id: '310095',
    space: '92048216',
    name: '内测体验群',
    count: 32,
    leader: '许欣',
    people: ['许欣', '林晗'],
    localProjects: []
  },
  {
    id: '310104',
    space: '92048256',
    name: '内测体验群',
    count: 14,
    leader: '赵宁',
    people: ['赵宁', '周雨'],
    localProjects: []
  },
  {
    id: '310112',
    space: '92048280',
    name: '研发效能交流群',
    count: 43,
    leader: '林晗',
    people: ['林晗'],
    localProjects: []
  }
]
const projects = [
  {
    name: 'Workbench',
    owner: '周雨',
    source: 'remote',
    groups: ['310041', '310067'],
    version: 'v0.6.0',
    goal: '团队协作与项目交付',
    stage: '计划',
    type: 'team'
  },
  {
    name: 'Workbench',
    owner: '陈岚',
    source: 'remote',
    groups: ['310067'],
    version: 'v0.6.1',
    goal: '交付工具联调',
    stage: '开发',
    type: 'team'
  },
  {
    name: 'Dev Portal',
    owner: '林晗',
    source: 'local',
    version: 'v1.4.2',
    goal: '项目纳入与自助配置',
    stage: '开发',
    type: 'team'
  },
  {
    name: 'Dev Portal',
    owner: '许欣',
    source: 'remote',
    groups: ['310095'],
    version: 'v1.4.3',
    goal: '内测体验反馈',
    stage: '开发',
    type: 'team'
  },
  {
    name: 'CI Templates',
    owner: '陈岚',
    source: 'remote',
    groups: ['310067'],
    version: 'v2.1.0',
    goal: '整理公共流水线模板',
    stage: '验收',
    type: 'team'
  },
  { name: '示例组件库', owner: '林晗', source: 'local', version: '—', goal: '', type: 'team' },
  {
    name: '工具实验台',
    owner: '周雨',
    source: 'local',
    version: '—',
    goal: '本地工具与用例',
    type: 'personal'
  }
]

const saved = () => {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey))
  } catch {
    return null
  }
}
const defaults = { bound: ['310041', '310067'], active: '310041' }
const stored = saved()
let { bound, active } = stored ?? defaults
let panel = ''
let selected = new Set()
let simulate = ''
let failure = ''
let notice = ''
let firstVisit = false
let firstPersonalProject = null
let firstProjectType = 'personal'
let firstProjectSource = 'git'
let firstProjectLocations = { git: '', local: '' }
const drafts = new Map()
const savedEndpoints = new Map()
const initialRegistrations = groups.map((group) => [...group.localProjects])
const initialTypes = projects.map((project) => project.type)
groups.forEach((group, index) => {
  group.localProjects = stored?.registrations?.[index] ?? group.localProjects
})
projects.forEach((project, index) => {
  project.type = stored?.types?.[index] ?? project.type
})
let unread = new Set(stored?.unread ?? [])
let source = 'all'
let type = 'all'
let density = 'detail'
let opener
const dialog = $('dialog')
const content = $('#dialog-content')
const title = $('#dialog-title')
const app = $('.app-body')
const reviewNav = $('.review nav')
const teamButton = $('#team')
const teamMenu = $('#team-menu')
const groupById = (id) => groups.find((group) => group.id === id)
const remember = () => {
  try {
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        bound,
        active,
        unread: [...unread],
        registrations: groups.map((group) => group.localProjects),
        types: projects.map((project) => project.type)
      })
    )
  } catch {}
}
const iconLabel = (name, label) =>
  `<span class="wb-icon-button" title="${label}">${svg(name)}</span>`
const action = (id, label, style = '', icon = '') =>
  `<button id="${id}" class="${style}">${icon ? svg(icon) : ''}${label}</button>`
const message = () =>
  failure
    ? `<p class="notice error" role="alert">${failure}</p>`
    : notice
      ? `<p class="notice" role="status">${notice}</p>`
      : ''

const repoKey = (project) =>
  `code.example.invalid/tools/${project.name.toLowerCase().replaceAll(' ', '-')}`
const hostLabel = (project) => (project.source === 'local' ? '本机' : `${project.owner} 的主机`)
const sharedInGroup = (project, id) =>
  project.source === 'local'
    ? groupById(id).localProjects.includes(project.name)
    : project.groups.includes(id)

function visibleSources(team) {
  if (firstVisit) {
    return []
  }
  if (firstPersonalProject) {
    return team ? [] : [firstPersonalProject]
  }
  const readable = bound.filter((id) => !unread.has(id) && (!team || id === team))
  return projects.filter(
    (project) =>
      (!team && project.source === 'local') || readable.some((id) => sharedInGroup(project, id))
  )
}

function setOptions(select, all, items) {
  const previous = select.value
  select.replaceChildren(new Option(all, ''), ...items.map(([id, label]) => new Option(label, id)))
  if (items.some(([id]) => id === previous)) {
    select.value = previous
  }
}

function drawViews() {
  const teamOptions = bound.map((id) => [id, groupById(id).name])
  for (const select of [$('#wall-team'), $('#workspace-team')]) {
    setOptions(select, '全部团队', teamOptions)
    select.disabled = !bound.length
  }
  const accessible = visibleSources('')
  const hosts = [...new Set(accessible.map(hostLabel))]
  setOptions(
    $('#workspace-host'),
    '全部主机',
    hosts.map((host) => [host, host])
  )
  const repositories = new Map(accessible.map((project) => [repoKey(project), project.name]))
  setOptions($('#workspace-project'), '全部项目', [...repositories])
  drawWall()
  drawWorkspace()
}

function drawWall() {
  const query = $('#project-search').value.trim().toLowerCase()
  const team = $('#wall-team').value
  const sources = visibleSources(team).filter(
    (project) =>
      project.name.toLowerCase().includes(query) &&
      (source === 'all' || project.source === source) &&
      (type === 'all' || project.type === type)
  )
  const status = $('#wall-directory-status')
  const unreadCount = team ? Number(unread.has(team)) : unread.size
  status.hidden = unreadCount === 0
  status.textContent = unreadCount ? `${unreadCount} 个团队目录暂不可读。` : ''
  $('#count').textContent = `${new Set(sources.map(repoKey)).size} 个项目`
  const section = (name, sectionSources) => {
    const byRepo = new Map()
    for (const project of sectionSources) {
      const key = repoKey(project)
      if (!byRepo.has(key)) {
        byRepo.set(key, [])
      }
      byRepo.get(key).push(project)
    }
    const entries = [...byRepo.values()]
    if (!entries.length) {
      return ''
    }
    return `<section class="wall-group">
      <h2>${name} <small>${entries.length}</small></h2>
      <div class="wall-grid">${entries.map(card).join('')}</div>
    </section>`
  }
  const readable = bound.filter((id) => !unread.has(id) && (!team || id === team))
  const teamSources = sources.filter((project) => project.type === 'team')
  $('#projects').innerHTML =
    readable
      .map((id) =>
        section(
          groupById(id).name,
          teamSources.filter((project) => sharedInGroup(project, id))
        )
      )
      .join('') +
      (team
        ? ''
        : section(
            '未登记的本机团队项目',
            teamSources.filter(
              (project) =>
                project.source === 'local' && !bound.some((id) => sharedInGroup(project, id))
            )
          ) +
          section(
            '个人项目',
            sources.filter((project) => project.type === 'personal')
          )) ||
    (firstVisit
      ? `<div class="first-wall">${action('first-project', '添加项目', 'primary', 'Plus')}</div>`
      : '<p class="empty">没有符合条件的项目。</p>')
  const firstProject = $('#first-project')
  if (firstProject) {
    firstProject.onclick = () => openPanel('welcome', firstProject)
  }
}

function card([project, ...otherSources]) {
  const hosts = [project, ...otherSources].map(hostLabel)
  const hostText = hosts.length > 1 ? `${hosts[0]} +${hosts.length - 1}` : hosts[0]
  return `<article class="pcard" data-card-mode="${density}">
    <div class="pcard-top"><span class="pcard-name">${project.name}</span>
      <div class="pcard-actions">${iconLabel('Folder', '代码仓操作')}${iconLabel('LayoutDashboard', '项目总览')}${iconLabel('Edit', '项目设置与项目信息')}${iconLabel('Dots', '项目操作')}</div>
    </div>
    <div class="pcard-identity"><span class="pcard-person-avatar">${project.owner[0]}</span><span class="pcard-owner-name">${project.owner}</span>
      <span class="pcard-source source" title="${hosts.join('、')}"><span class="pcard-source-avatar"><span class="pcard-source-dot is-online"></span>${project.source === 'local' ? '本' : project.owner[0]}</span><span class="pcard-source-label">${hostText}</span></span>
    </div>
    <div class="pcard-version"><span class="pcard-version-value">${project.version}</span><span class="pcard-release">发布 —</span></div>
    <div class="pcard-delivery"><p class="pcard-brief">${project.goal}</p></div>
    <div class="pcard-footer"><div class="pcard-stages">${['计划', '任务', '验收'].map((step) => `<button disabled><span>${step}</span><strong>—</strong></button>`).join('')}</div></div>
  </article>`
}

function drawWorkspace() {
  const team = $('#workspace-team').value
  const host = $('#workspace-host').value
  const repository = $('#workspace-project').value
  const list = visibleSources(team).filter(
    (project) =>
      (!host || hostLabel(project) === host) && (!repository || repoKey(project) === repository)
  )
  $('#workspace-projects').innerHTML = [...new Set(list.map((project) => project.name))]
    .map((name) => `<li>${svg('Folder')}${name}</li>`)
    .join('')
  $('#workspace-count').textContent = `${list.length} 个工作区`
  const row = (project) =>
    `<article class="workspace-row"><strong>${project.name}</strong><span class="subtle">${project.version} · ${hostLabel(project)}</span></article>`
  const hosts = [...new Set(list.map(hostLabel))]
  $('#workspaces').innerHTML =
    ($('#merge-hosts').checked
      ? list.map(row).join('')
      : hosts
          .map(
            (label) =>
              `<h3>${label}</h3>${list
                .filter((project) => hostLabel(project) === label)
                .map(row)
                .join('')}`
          )
          .join('')) || '<p class="empty">没有符合条件的工作区。</p>'
}

function moveTo(next, focus, keepNotice = false) {
  panel = next
  selected = new Set()
  if (!keepNotice) {
    failure = ''
    notice = ''
  }
  if (panel === 'settings') {
    drawSettings(focus)
  } else if (panel === 'welcome' || panel === 'admission' || panel === 'pending') {
    drawWelcome()
  } else {
    drawPicker()
  }
}

function hideTeamMenu() {
  teamMenu.hidden = true
  teamButton.setAttribute('aria-expanded', 'false')
}

function showTeamMenu() {
  teamMenu.innerHTML = `${bound
    .map(
      (id) =>
        `<button data-team-id="${id}">${groupById(id).name}<small class="subtle">${id}</small></button>`
    )
    .join('')}
    ${action('add-team', '添加团队', 'add-team', 'Plus')}
    <div id="team-menu-status"></div>`
  teamMenu.hidden = false
  teamButton.setAttribute('aria-expanded', 'true')
  for (const button of $$('[data-team-id]', teamMenu)) {
    button.onclick = () => {
      const id = button.dataset.teamId
      if (simulate === 'openFailure' || unread.has(id)) {
        simulate = ''
        $('#team-menu-status').innerHTML =
          `<p class="notice error" role="alert">无法读取 ${groupById(id).name} 的目录，请重试。</p>`
        return
      }
      active = id
      remember()
      openPanel('settings', teamButton)
    }
  }
  $('#add-team').onclick = () => openPanel('add', teamButton)
  $('button', teamMenu).focus()
}

function openPanel(next, trigger) {
  hideTeamMenu()
  if (!dialog.open) {
    opener = trigger
    dialog.show()
    dialog.setAttribute('aria-modal', 'true')
    app.inert = true
  }
  moveTo(next)
}

function closePanel() {
  dialog.close()
  app.inert = false
  panel = ''
  opener?.focus()
}

function cancelPanel() {
  if (panel === 'edit') {
    moveTo('settings', '#edit-team')
  } else {
    closePanel()
  }
}

function dialogHeading(label, wide = false) {
  dialog.classList.toggle('wide', wide)
  title.innerHTML = `${wide ? svg('UsersRound') : ''}${label}`
}

function drawSettings(focus) {
  const group = groupById(active)
  const entries = new Map(
    projects
      .filter((project) => sharedInGroup(project, group.id))
      .map((project) => [repoKey(project), project.name])
  )
  dialogHeading('团队设置', true)
  content.innerHTML = `
    <div class="identity">
      <div class="identity-fields"><strong>${group.name}</strong><dl>
        <div><dt class="subtle">团队群 ID</dt><dd>${group.id}</dd></div>
        <div><dt class="subtle">群空间 ID</dt><dd>${group.space}</dd></div>
      </dl></div>
      <div class="actions">
        ${action('edit-team', '修改团队', '', 'Pencil')}
      </div>
    </div>
    ${message()}
    <div class="directory">
      <div class="section-head"><h3>成员与主机</h3>${iconLabel('RefreshCw', '刷新当前团队目录')}</div>
      <table aria-label="成员与主机">
        <thead><tr><th class="subtle">成员</th><th class="subtle">主机与 Orca 地址</th></tr></thead>
        <tbody>${group.people
          .map(
            (person) => `<tr>
          <td><div class="person"><span class="pcard-person-avatar">${person[0]}</span><div><strong>${person}</strong><div class="subtle">${person === group.leader ? '群主' : '成员'}</div></div></div></td>
          <td><input aria-label="${person} 的 Orca 地址" ${person === signedInMember ? '' : 'readonly'} placeholder="Orca 共享地址"></td>
        </tr>`
          )
          .join('')}</tbody>
      </table>
      <div class="section-head"><h3>团队项目</h3>${action('register', '登记项目', '', 'Plus')}</div>
      <div id="register-form"></div>
      ${
        entries.size
          ? `<table aria-label="团队项目目录"><thead><tr><th class="subtle">团队项目</th></tr></thead>
        <tbody>${[...entries].map(([key, name]) => `<tr><td><strong>${name}</strong><div class="subtle">${key}</div></td></tr>`).join('')}</tbody></table>`
          : '<p class="subtle">群空间还没有登记团队项目。点击「登记项目」选择要共享的本机项目。</p>'
      }
    </div>
    <div class="footer">${action('view-directory', '查看群空间文件')}${action('save-directory', '保存到群空间', 'primary')}</div>`
  $('#edit-team').onclick = () => moveTo('edit')
  $$('tbody input', content).forEach((input, index) => {
    const defaultValue =
      group.people[index] === signedInMember ? 'wss://host.example.invalid:7340' : ''
    input.value = input.readOnly
      ? defaultValue
      : (drafts.get(group.id) ?? savedEndpoints.get(group.id) ?? defaultValue)
    if (!input.readOnly) {
      input.oninput = () => drafts.set(group.id, input.value)
    }
  })
  $('#save-directory').onclick = () => {
    if (drafts.has(group.id)) {
      savedEndpoints.set(group.id, drafts.get(group.id))
      drafts.delete(group.id)
    }
    notice = '已保存示例目录。'
    drawSettings('#save-directory')
  }
  $('#view-directory').onclick = () => {
    notice = `当前群目录为 BW/team.json，群空间 ID 为 ${group.space}。`
    drawSettings('#view-directory')
  }
  $('#register').onclick = () => drawRegistration(group)
  $(focus ?? '#edit-team').focus()
}

function drawRegistration(group) {
  const available = projects.filter(
    (project) => project.source === 'local' && !sharedInGroup(project, group.id)
  )
  const form = $('#register-form')
  form.innerHTML = available.length
    ? `<p class="subtle">所选本机项目将共享到 ${group.name}。</p>
       <div id="register-projects" class="group-list" role="group" aria-label="选择本机项目">
         ${available.map((project, index) => `<label class="group-row"><input type="checkbox" value="${index}"><span>${project.name}</span></label>`).join('')}
       </div>
       <div class="footer">
         <span id="register-count" class="subtle" aria-live="polite">已选择 0 个项目</span>
         <div class="actions">${action('cancel-register', '取消')}${action('confirm-register', '登记', 'primary')}</div>
       </div>`
    : '<p class="subtle">所有本机项目均已在此群登记。</p>'
  if (!available.length) {
    return
  }
  const list = $('#register-projects')
  const confirm = $('#confirm-register')
  const checkedProjects = () =>
    $$('input:checked', list).map((input) => available[Number(input.value)])
  confirm.disabled = true
  list.onchange = () => {
    const count = checkedProjects().length
    $('#register-count').textContent = `已选择 ${count} 个项目`
    confirm.disabled = count === 0
  }
  $('input', list).focus()
  $('#cancel-register').onclick = () => {
    form.innerHTML = ''
    $('#register').focus()
  }
  confirm.onclick = () => {
    const selectedProjects = checkedProjects()
    for (const project of selectedProjects) {
      group.localProjects.push(project.name)
      project.type = 'team'
    }
    notice = `已将 ${selectedProjects.length} 个本机项目登记到 ${group.name}。`
    remember()
    drawViews()
    drawSettings('#register')
  }
}

function groupRow(group, inputType, checked, disabled, label = '') {
  return `<label class="group-row">
    <input type="${inputType}" name="group" value="${group.id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
    <span><span class="group-name">${group.name}</span><small>${group.count} 人 · 群主 ${group.leader}</small></span>
    ${label ? `<span class="subtle">${label}</span>` : ''}
  </label>`
}

function drawPicker(query = '', focus = '#group-picker-button') {
  const first = panel === 'first'
  const editing = panel === 'edit'
  dialogHeading(editing ? '修改团队' : first ? '连接团队' : '添加团队')
  content.innerHTML = `
    <label class="search-label" for="group-picker-button">WeLink 群名称</label>
    <button id="group-picker-button" class="picker-trigger" aria-expanded="false" aria-controls="group-picker"><span id="group-picker-label">选择 WeLink 群</span><span aria-hidden="true">⌄</span></button>
    <div id="group-picker" class="picker-popup" hidden>
      <input id="group-search" type="search" aria-label="搜索群名称" placeholder="搜索群名称" autocomplete="off">
      <div id="group-list" class="group-list" role="group" aria-label="WeLink 群组"></div>
    </div>
    <p id="picked-group-ids" class="subtle" hidden></p>
    ${message()}
    <div class="footer">
      <span id="selected-count" class="subtle" aria-live="polite"></span>
      <div class="actions">${action('cancel', '取消')}${action('confirm', editing ? '确认修改' : '添加团队', 'primary')}</div>
    </div>`
  const search = $('#group-search')
  const picker = $('#group-picker')
  const trigger = $('#group-picker-button')
  const togglePicker = (open) => {
    picker.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
    ;(open ? search : trigger).focus()
  }
  trigger.onclick = () => togglePicker(picker.hidden)
  search.value = query
  const updateCount = () => {
    const [selectedId] = selected
    $('#selected-count').textContent = first ? `已选择 ${selected.size} 个群组` : ''
    $('#group-picker-label').textContent =
      [...selected].map((id) => groupById(id).name).join('、') || '选择 WeLink 群'
    const ids = $('#picked-group-ids')
    ids.hidden = first || !selectedId
    ids.textContent = ids.hidden
      ? ''
      : `群 ID ${selectedId} · 群空间 ID ${groupById(selectedId).space}`
    $('#confirm').disabled = selected.size === 0
  }
  const updateList = () => {
    const visible = groups.filter((group) =>
      group.name.toLowerCase().includes(search.value.trim().toLowerCase())
    )
    $('#group-list').innerHTML =
      visible
        .map((group) =>
          groupRow(
            group,
            first ? 'checkbox' : 'radio',
            selected.has(group.id) || (first && bound.includes(group.id)),
            bound.includes(group.id),
            editing && group.id === active
              ? '当前团队'
              : bound.includes(group.id)
                ? '已添加'
                : failure && selected.has(group.id)
                  ? '待重试'
                  : ''
          )
        )
        .join('') || '<p class="empty">未找到匹配的 WeLink 群。</p>'
  }
  search.addEventListener('input', updateList)
  $('#group-list').onchange = ({ target }) => {
    if (!first) {
      selected.clear()
    }
    if (target.checked) {
      selected.add(target.value)
    } else {
      selected.delete(target.value)
    }
    updateCount()
    if (!first) {
      togglePicker(false)
    }
  }
  $('#confirm').onclick = () => submitSelection(search.value)
  $('#cancel').onclick = cancelPanel
  updateList()
  updateCount()
  $(focus).focus()
}

function drawWelcome() {
  dialogHeading('添加第一个项目', true)
  if (panel === 'pending') {
    content.innerHTML = `<p class="subtle">团队项目的下一步正在评审。</p>
      <div class="footer">${action('back', '返回')}</div>`
    $('#back').onclick = () => moveTo('admission')
    $('#back').focus()
    return
  }
  if (panel === 'welcome') {
    content.innerHTML = `<h3>你想添加哪类项目？</h3>
      <div class="welcome-choices">
        <label><input type="radio" name="first-type" value="personal" ${firstProjectType === 'personal' ? 'checked' : ''}> <strong>个人项目</strong><span class="subtle">在本机管理项目和工作区</span></label>
        <label><input type="radio" name="first-type" value="team" ${firstProjectType === 'team' ? 'checked' : ''}> <strong>团队项目</strong><span class="subtle">与团队成员协作</span></label>
      </div><div class="footer">${action('next', '下一步', 'primary')}</div>`
    $('#next').onclick = () => {
      firstProjectType = $('input[name="first-type"]:checked', content).value
      moveTo('admission')
    }
    $('input:checked', content).focus()
    return
  }
  content.innerHTML = `<form id="first-admission"><h3>选择项目来源</h3>
    <div class="welcome-choices">
      <label><input type="radio" name="admission" value="git" ${firstProjectSource === 'git' ? 'checked' : ''}> Git 仓库</label>
      <label><input type="radio" name="admission" value="local" ${firstProjectSource === 'local' ? 'checked' : ''}> 本地目录</label>
    </div>
    <label class="search-label" for="first-location" id="first-location-label">Git URL</label>
    <div class="actions"><input id="first-location" required placeholder="https://code.example.invalid/tools/repo.git" autocomplete="off">
    <button type="button" id="choose-example-folder" hidden>选择目录</button></div>
    <div class="footer"><button type="button" id="back">返回</button><button class="primary" type="submit">${firstProjectType === 'personal' ? '添加项目' : '下一步'}</button></div>
    </form>`
  const location = $('#first-location')
  const chooseFolder = $('#choose-example-folder')
  const updateLocation = () => {
    const git = firstProjectSource === 'git'
    $('#first-location-label').textContent = git ? 'Git URL' : '目录'
    location.value = firstProjectLocations[firstProjectSource]
    location.placeholder = git ? 'https://code.example.invalid/tools/repo.git' : '选择本地目录'
    chooseFolder.hidden = git
  }
  for (const radio of $$('input[name="admission"]', content)) {
    radio.onchange = () => {
      firstProjectSource = radio.value
      updateLocation()
    }
  }
  location.oninput = () => {
    firstProjectLocations[firstProjectSource] = location.value
  }
  chooseFolder.onclick = () => {
    firstProjectLocations.local = 'D:\\Projects\\工具实验台'
    updateLocation()
  }
  updateLocation()
  $('#back').onclick = () => moveTo('welcome')
  $('#first-admission').onsubmit = (event) => {
    event.preventDefault()
    if (firstProjectType === 'team') {
      moveTo('pending')
      return
    }
    closePanel()
    firstVisit = false
    const name = location.value
      .trim()
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1)
      .replace(/\.git$/i, '')
    const label = document.createElement('span')
    label.textContent = name || '本机项目'
    firstPersonalProject = {
      name: label.innerHTML,
      type: 'personal',
      source: 'local',
      owner: signedInMember,
      version: '—',
      goal: ''
    }
    drawViews()
    $('#open-wall').focus()
  }
  location.focus()
}

function submitSelection(query) {
  const accepted = [...selected]
  if (panel === 'edit') {
    const [replacement] = accepted
    if (simulate === 'editFailure') {
      simulate = ''
      failure = '无法读取新团队的目录，原团队绑定和未保存的内容已保留。'
      drawPicker(query, '#confirm')
      return
    }
    bound = bound.map((id) => (id === active ? replacement : id))
    unread.delete(active)
    drafts.delete(active)
    active = replacement
    remember()
    drawViews()
    notice = '已修改团队绑定。'
    moveTo('settings', '#edit-team', true)
    return
  }
  const first = panel === 'first'
  const failed = simulate === 'failure' ? accepted.pop() : undefined
  simulate = ''
  bound = [...bound, ...accepted]
  active ??= accepted[0] ?? null
  remember()
  drawViews()
  if (failed) {
    selected = new Set([failed])
    failure = `${accepted.length ? `已添加 ${accepted.length} 个群组。` : ''}${groupById(failed).name}读取群空间失败，可重试添加。`
    drawPicker(query, '#confirm')
  } else {
    notice = `已添加 ${accepted.length} 个群组。可在各团队详情里登记本机项目。`
    failure = ''
    if (first) {
      moveTo('settings', '#edit-team', true)
    } else {
      closePanel()
      showTeamMenu()
      $('#team-menu-status').innerHTML = `<p class="notice" role="status">${notice}</p>`
      $(`[data-team-id="${accepted[0]}"]`, teamMenu).focus()
    }
  }
}

function startScene(scene, trigger) {
  hideTeamMenu()
  closePanel()
  opener = undefined
  drafts.clear()
  savedEndpoints.clear()
  groups.forEach((group, index) => {
    group.localProjects = [...initialRegistrations[index]]
  })
  $('#sharing-guide').hidden = scene !== 'sharing'
  if (scene === 'sharing') {
    groupById('310041').localProjects = []
  }
  projects.forEach((project, index) => {
    project.type = initialTypes[index]
  })
  unread = new Set(scene === 'wall' ? ['310112'] : [])
  simulate = scene
  firstVisit = scene === 'welcome'
  firstPersonalProject = null
  firstProjectType = 'personal'
  firstProjectSource = 'git'
  firstProjectLocations = { git: '', local: '' }
  bound = ['first', 'failure', 'welcome'].includes(scene)
    ? []
    : scene === 'add'
      ? ['310041']
      : scene === 'sharing'
        ? [...defaults.bound, '310112']
        : [...defaults.bound, ...unread]
  active = bound[0] ?? null
  for (const id of ['wall-team', 'workspace-team', 'workspace-host', 'workspace-project']) {
    $(`#${id}`).value = ''
  }
  switchPage(scene === 'workspace')
  remember()
  drawViews()
  if (scene === 'wall' || scene === 'workspace' || scene === 'sharing') {
    trigger.focus()
    return
  }
  if (scene === 'welcome') {
    openPanel('welcome', trigger)
  } else if (scene === 'teams' || scene === 'openFailure') {
    showTeamMenu()
  } else if (scene === 'add') {
    openPanel('add', teamButton)
  } else if (scene === 'edit' || scene === 'editFailure') {
    openPanel('edit', teamButton)
  } else {
    openPanel('first', teamButton)
  }
}

function toggleWorkspaceOptions(open) {
  $('#workspace-options').hidden = !open
  $('#workspace-options-button').setAttribute('aria-expanded', String(open))
}

function switchPage(workspace) {
  hideTeamMenu()
  toggleWorkspaceOptions(false)
  $('.wb-wall-page').hidden = workspace
  $('.workspace-page').hidden = !workspace
  $('#open-wall').classList.toggle('current', !workspace)
  $('#open-workspace').classList.toggle('current', workspace)
}

document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.team-entry')) {
    hideTeamMenu()
  }
  if (!event.target.closest('#workspace-options, #workspace-options-button')) {
    toggleWorkspaceOptions(false)
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !teamMenu.hidden) {
    hideTeamMenu()
    teamButton.focus()
    return
  }
  if (event.key === 'Escape' && !$('#workspace-options').hidden) {
    toggleWorkspaceOptions(false)
    $('#workspace-options-button').focus()
    return
  }
  if (!dialog.open) {
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelPanel()
  }
  if (event.key === 'Tab' && dialog.contains(document.activeElement)) {
    const focusable = $$('button:not(:disabled), input:not(:disabled), select', dialog).filter(
      (element) => element.getClientRects().length > 0
    )
    const boundary = event.shiftKey ? focusable[0] : focusable.at(-1)
    if (document.activeElement === boundary) {
      event.preventDefault()
      ;(event.shiftKey ? focusable.at(-1) : focusable[0]).focus()
    }
  }
})

for (const element of $$('[data-icon]')) {
  element.innerHTML = svg(element.dataset.icon)
}
for (const button of $$('[data-scene]', reviewNav)) {
  button.onclick = () => startScene(button.dataset.scene, button)
}
teamButton.onclick = () => {
  if (!bound.length) {
    openPanel('first', teamButton)
  } else if (teamMenu.hidden) {
    showTeamMenu()
  } else {
    hideTeamMenu()
  }
}
$('#close-dialog').onclick = cancelPanel
$('#project-search').oninput = drawWall
$('#wall-team').onchange = drawWall
$('#open-wall').onclick = () => switchPage(false)
$('#open-workspace').onclick = () => switchPage(true)
$('#workspace-options-button').onclick = () =>
  toggleWorkspaceOptions($('#workspace-options').hidden)
for (const control of $$('#workspace-options select, #merge-hosts')) {
  control.onchange = drawWorkspace
}
for (const button of $$('.wallbar button')) {
  button.onclick = () => {
    if (button.dataset.source) {
      source = button.dataset.source
    }
    if (button.dataset.type) {
      type = button.dataset.type
    }
    if (button.dataset.density) {
      density = button.dataset.density
    }
    for (const peer of $$('button', button.parentElement)) {
      peer.setAttribute('aria-pressed', peer === button)
    }
    drawWall()
  }
}
$('#theme').onclick = () => {
  const dark = document.documentElement.classList.toggle('dark')
  $('#theme').textContent = dark ? '浅色' : '深色'
}
$('#reset').onclick = () => {
  try {
    sessionStorage.removeItem(storageKey)
  } catch {}
  location.reload()
}
drawViews()
