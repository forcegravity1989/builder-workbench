const find = (selector) => document.querySelector(selector)
const hosts = ['林安的主机', '韩岚的主机', '陈远的主机']
const panel = find('#panel')
const dialog = find('dialog')
const menu = find('[role=menu]')
const form = find('form')
const search = find('input[type=search]')
const recipients = new Map()
const events = []
const drafts = [[], []]
const submitted = []
let current = 0
let kind = 'pr'
let opened = false
let sentCount = 0
let timer

function toast(message) {
  clearTimeout(timer)
  find('output').textContent = message
  find('output').hidden = false
  timer = setTimeout(() => {
    find('output').hidden = true
  }, 2200)
}

function record(sender, targets, type, title) {
  events.unshift({ sender, targets, type, title, hidden: new Set() })
}
record(0, [1], 'pr', '请求评审 PR #383')
record(1, [0], 'pr', '请求评审 PR #382')

function press(selector, active) {
  find(selector).setAttribute('aria-pressed', String(active))
}
function showNotifications() {
  const visible = events.filter(
    (e) => !e.hidden.has(current) && (e.sender === current || e.targets.includes(current))
  )
  find('#bell').textContent = `评审通知 · ${visible.length}`
  press('#pr', kind === 'pr')
  press('#prototype', kind === 'prototype')
  for (const outgoing of [true, false]) {
    const list = find(outgoing ? '#outgoing' : '#incoming')
    list.replaceChildren()
    for (const event of visible.filter(
      (e) => e.type === kind && (e.sender === current) === outgoing
    )) {
      const row = document.createElement('div')
      row.className = 'event'
      const open = document.createElement('button')
      open.textContent = outgoing
        ? `${event.title} · 已送达 ${event.targets.map((id) => hosts[id]).join('、')}`
        : `${hosts[event.sender]} · ${event.title}`
      open.onclick = () => {
        panel.hidden = true
        if (event.type === 'pr') {
          toast(`${event.title} · 在产品中打开评审详情`)
          return
        }
        opened = true
        showPage(true)
      }
      const remove = document.createElement('button')
      remove.title = '删除这条评审通知'
      remove.textContent = '×'
      remove.onclick = () => {
        event.hidden.add(current)
        showNotifications()
      }
      row.append(open, remove)
      list.append(row)
    }
    if (!list.childElementCount) {
      list.textContent = outgoing ? '暂无发出的评审' : '暂无待我评审的请求'
    }
  }
}
find('#bell').onclick = () => {
  panel.hidden = !panel.hidden
}
find('#close').onclick = () => {
  panel.hidden = true
}
find('#refresh').onclick = () => {
  showNotifications()
  toast('评审动态已刷新')
}
for (const type of ['pr', 'prototype']) {
  find(`#${type}`).onclick = () => {
    kind = type
    showNotifications()
  }
}

function selected() {
  return Array.from(document.querySelectorAll('#hosts :checked'), (input) => Number(input.value))
}
function updateCount() {
  const total = selected().length
  find('#count').textContent = `收件主机 · 已选 ${total} 台`
  find('#send').textContent = `发送至 ${total} 台主机`
  find('#send').disabled = !total
}
function choose(type) {
  kind = type
  panel.hidden = true
  menu.hidden = true
  find('#title').textContent = kind === 'pr' ? '发送评审' : '邀请评审'
  find('#description').textContent =
    kind === 'pr'
      ? 'example/workbench-demo #383 · 通知：打通评审旅程'
      : 'prototype.html · 林安的主机'
  search.value = ''
  find('#empty').hidden = true
  find('#hosts').replaceChildren()
  hosts.forEach((name, id) => {
    if (id === current) {
      return
    }
    const label = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.value = String(id)
    box.checked = recipients.get(current + kind)?.includes(id) ?? false
    box.onchange = updateCount
    label.append(box, name)
    find('#hosts').append(label)
  })
  updateCount()
  dialog.showModal()
}
search.oninput = () => {
  for (const label of find('#hosts').children) {
    label.hidden = !label.textContent.includes(search.value.trim())
  }
  find('#empty').hidden = !!find('label:not([hidden])')
}
find('#sendMenu').onclick = () => {
  menu.hidden = !menu.hidden
}
find('aside').oncontextmenu = (e) => {
  e.preventDefault()
  menu.hidden = false
}
find('[role=menuitem]').onclick = () => choose('pr')
find('#invite').onclick = () => choose('prototype')
find('#cancel').onclick = () => dialog.close()
find('#send').onclick = () => {
  const targets = selected()
  recipients.set(current + kind, targets)
  record(current, targets, kind, kind === 'pr' ? '请求评审 PR #383' : '邀请评审 · prototype.html')
  dialog.close()
  showNotifications()
  toast(`已送达 ${targets.length} 台主机`)
}

function showNotes() {
  const notes = current ? drafts[1] : [...drafts[0], ...submitted]
  find('#notes').replaceChildren()
  for (const note of notes) {
    const row = document.createElement('p')
    row.textContent = note
    find('#notes').append(row)
  }
  if (!notes.length) {
    find('#notes').textContent = '暂无批注'
  }
  const done = current ? submitted.length === notes.length : sentCount === notes.length
  find('#submit').disabled = done
  find('#submit').textContent = current
    ? (done && notes.length ? '已提交给' : '提交给') + hosts[0]
    : done && notes.length
      ? '已发送给工作模型'
      : '发送给模型'
}
function annotate(active) {
  press('#annotate', active)
  for (const button of document.querySelectorAll('[data-target]')) {
    button.disabled = !active
  }
  form.hidden = true
}
find('#annotate').onclick = () => annotate(find('[data-target]').disabled)
for (const button of document.querySelectorAll('[data-target]')) {
  button.onclick = () => {
    find('#target').textContent = `批注「${button.dataset.target}」`
    form.hidden = false
    find('textarea').focus()
  }
}
find('#discard').onclick = () => {
  form.hidden = true
  form.reset()
}
form.onsubmit = (e) => {
  e.preventDefault()
  const text = find('textarea').value.trim()
  if (!text) {
    return
  }
  drafts[current].push(`${hosts[current].slice(0, 2)} · ${find('#target').textContent} · ${text}`)
  form.reset()
  annotate(false)
  showNotes()
}
find('#submit').onclick = () => {
  if (current) {
    const additions = drafts[1].slice(submitted.length)
    submitted.push(...additions)
    record(1, [0], 'prototype', `提交了 ${additions.length} 条批注`)
    showNotifications()
    toast('已提交给林安的主机')
  } else {
    sentCount = drafts[0].length + submitted.length
    toast('批注已发送给我的工作模型')
  }
  showNotes()
}
function showPage(browser) {
  press('#session', !browser)
  press('#browser', browser)
  find('#chat').hidden = browser
  find('#waiting').hidden = !browser || !current || opened
  find('#document').hidden = !browser || Boolean(current && !opened)
  find('#model').textContent = !current && sentCount ? `已向模型发送 ${sentCount} 条批注` : ''
  showNotes()
}
find('#browser').onclick = () => showPage(true)
find('#session').onclick = () => showPage(false)
function switchHost(id) {
  current = id
  press('#owner', !id)
  press('#reviewer', !!id)
  menu.hidden = true
  panel.hidden = true
  form.reset()
  annotate(false)
  find('#host').textContent = hosts[id]
  find('#tree').textContent = id ? 'issue-201-review' : 'issue-184-export'
  find('#invite').hidden = !!id
  find('#path').textContent = id
    ? 'prototype.html · 林安的文档 · 只读预览'
    : 'prototype.html · 本地文档'
  showPage(true)
  showNotifications()
}
find('#owner').onclick = () => switchHost(0)
find('#reviewer').onclick = () => switchHost(1)
switchHost(0)
