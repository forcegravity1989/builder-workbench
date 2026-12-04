import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000

export function userDataRoot(env = process.env) {
  const home = env.HOME || env.USERPROFILE || homedir()
  return join(home, '.workbench', 'welink-meeting')
}

function assertDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`日期必须是 YYYY-MM-DD，实际为「${date}」`)
  }
}

function parseTime(value, field) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || '')
  if (!match) {
    throw new Error(`${field} 必须是 HH:mm`)
  }
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) {
    throw new Error(`${field} 不是有效时间`)
  }
  return { hour, minute }
}

function shanghaiDateTime(date, time) {
  assertDate(date)
  const { hour, minute } = parseTime(time, '会议时间')
  return new Date(
    `${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`
  )
}

function dateInShanghai(value) {
  const local = new Date(value.getTime() + SHANGHAI_OFFSET_MS)
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    weekday: local.getUTCDay(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes()
  }
}

function formatDate({ year, month, day }) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function cleanId(value, field) {
  const id = String(value || '').trim()
  if (!id) {
    throw new Error(`${field}不能为空`)
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new Error(`${field}只能包含字母、数字、点、下划线和短横线`)
  }
  return id
}

export function submittedAccount(person) {
  const w3account = String(person?.w3account || '').trim()
  if (!w3account) {
    return null
  }
  return w3account
}

export function validateProfile(profile, { allowDraft = false } = {}) {
  if (!profile || typeof profile !== 'object') {
    throw new Error('例会配置必须是对象')
  }
  if (profile.status === 'draft' && !allowDraft) {
    throw new Error('这是待确认草稿：补齐与会人的 w3account 并把 status 改为 active 后再订会')
  }
  if (profile.status && !['active', 'draft'].includes(profile.status)) {
    throw new Error(`不支持的配置状态：${profile.status}`)
  }
  cleanId(profile.id, '配置 ID')
  if (!String(profile.name || '').trim()) {
    throw new Error('例会名称不能为空')
  }
  if (!String(profile.subject || '').trim()) {
    throw new Error('会议主题不能为空')
  }
  const weekday = profile.recurrence?.weekday
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    throw new Error('周期 weekday 必须是 0–6（周日到周六）')
  }
  parseTime(profile.recurrence.startTime, '开始时间')
  parseTime(profile.recurrence.endTime, '结束时间')
  if (profile.recurrence.timezone !== 'Asia/Shanghai') {
    throw new Error('当前仅支持 Asia/Shanghai 时区')
  }
  if (!Array.isArray(profile.attendees) || profile.attendees.length === 0) {
    throw new Error('至少需要一名与会人')
  }
  const accounts = []
  for (const attendee of profile.attendees) {
    if (!String(attendee?.name || '').trim()) {
      throw new Error('每名与会人都需要姓名')
    }
    const account = submittedAccount(attendee)
    if (!account) {
      if (allowDraft) {
        continue
      }
      throw new Error(`${attendee.name} 没有可提交的 w3account，不能加入会议`)
    }
    if (String(attendee.account || account).trim() !== account) {
      throw new Error(`${attendee.name} 的 account 必须等于 w3account，不能改用 welinkId`)
    }
    if (accounts.includes(account)) {
      throw new Error(`与会人账号重复：${account}，请核对名单`)
    }
    accounts.push(account)
  }
  if (!allowDraft && accounts.length !== profile.attendees.length) {
    throw new Error('有与会人没有 w3account')
  }
  if (!Array.isArray(profile.topics) || profile.topics.length === 0) {
    throw new Error('至少需要一个固定议题')
  }
  const topicKeys = new Set()
  const accountSet = new Set(accounts)
  for (const topic of profile.topics) {
    const key = cleanId(topic.key, '议题 key')
    if (topicKeys.has(key)) {
      throw new Error(`议题 key 重复：${key}`)
    }
    topicKeys.add(key)
    if (!topic.name || !topic.category) {
      throw new Error(`议题 ${key} 缺少名称或类别`)
    }
    if (!Array.isArray(topic.members) || topic.members.length === 0) {
      throw new Error(`议题 ${key} 缺少负责人`)
    }
    if (!allowDraft) {
      for (const member of topic.members) {
        if (!accountSet.has(String(member).trim())) {
          throw new Error(`议题 ${topic.name} 的负责人不在与会人 w3account 列表中`)
        }
      }
    }
  }
  if (!profile.notification || typeof profile.notification !== 'object') {
    throw new Error('缺少通知配置')
  }
  if (!allowDraft && (!profile.notification.groupId || !profile.notification.groupName)) {
    throw new Error('通知配置需要群名称和群 ID')
  }
  if (profile.minutes != null && typeof profile.minutes !== 'object') {
    throw new Error('minutes 配置必须是对象')
  }
  if (profile.minutes?.template != null && typeof profile.minutes.template !== 'string') {
    throw new Error('纪要模板必须是文本')
  }
  return profile
}

export function resolveMeetingDate(profile, { now = new Date(), date } = {}) {
  validateProfile(profile)
  const targetDate = (() => {
    if (date) {
      assertDate(date)
      return date
    }
    const localNow = dateInShanghai(now)
    const { hour, minute } = parseTime(profile.recurrence.startTime, '开始时间')
    let delta = (profile.recurrence.weekday - localNow.weekday + 7) % 7
    if (
      delta === 0 &&
      (localNow.hour > hour || (localNow.hour === hour && localNow.minute >= minute))
    ) {
      delta = 7
    }
    const localMidnightUtc = Date.UTC(localNow.year, localNow.month - 1, localNow.day)
    return formatDate(
      dateInShanghai(new Date(localMidnightUtc + delta * 86400000 - SHANGHAI_OFFSET_MS))
    )
  })()
  const start = shanghaiDateTime(targetDate, profile.recurrence.startTime)
  const end = shanghaiDateTime(targetDate, profile.recurrence.endTime)
  if (end <= start) {
    throw new Error('结束时间必须晚于开始时间')
  }
  return { date: targetDate, start, end }
}

function renderNotification(profile, context) {
  const topics = profile.topics.map((topic, index) => `${index + 1}. ${topic.name}`).join('\n')
  const locationLine = context.location ? `地点：${context.location}\n` : ''
  const url = context.url || '（创建视频会议后生成）'
  const template =
    profile.notification.template ||
    '【{subject}】\n时间：{date} {startTime}–{endTime}\n{locationLine}议题：\n{topics}\n\n入会：\n{url}'
  for (const field of ['{date}', '{startTime}', '{endTime}', '{topics}', '{url}']) {
    if (!template.includes(field)) {
      throw new Error(`群通知模板缺少 ${field}，请修正后重新预览`)
    }
  }
  return template
    .replaceAll('{subject}', profile.subject)
    .replaceAll('{date}', context.date)
    .replaceAll('{startTime}', profile.recurrence.startTime)
    .replaceAll('{endTime}', profile.recurrence.endTime)
    .replaceAll('{locationLine}', locationLine)
    .replaceAll('{topics}', topics)
    .replaceAll('{url}', url)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function buildPlan(profile, { date, location, now = new Date() } = {}) {
  validateProfile(profile)
  const occurrence = resolveMeetingDate(profile, { date, now })
  const room = String(location || '').trim() || null
  const attendees = profile.attendees.map((person) => ({
    name: person.name,
    employeeNo: person.employeeNo || null,
    w3account: submittedAccount(person)
  }))
  const accounts = attendees.map((person) => person.w3account)
  return {
    schemaVersion: 1,
    profileId: profile.id,
    profileName: profile.name,
    subject: profile.subject,
    date: occurrence.date,
    start: occurrence.start.toISOString(),
    end: occurrence.end.toISOString(),
    location: room,
    attendees,
    topics: profile.topics.map(({ key, name, category, members }) => ({
      key,
      name,
      category,
      members: members.map((member) => String(member).trim())
    })),
    aiMinutes: '创建视频会议时 AI 听默认开启',
    meeting: {
      create: {
        subject: profile.subject,
        startTime: occurrence.start.getTime(),
        endTime: occurrence.end.getTime(),
        attendees: accounts
      }
    },
    notification: {
      groupId: String(profile.notification.groupId),
      groupName: profile.notification.groupName,
      previewText: renderNotification(profile, {
        date: occurrence.date,
        location: room,
        url: '（创建视频会议后生成）'
      }),
      template: profile.notification.template || null
    }
  }
}

function stable(value) {
  if (Array.isArray(value)) {
    return value.map(stable)
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])])
    )
  }
  return value
}

export function confirmationToken(plan) {
  return createHash('sha256')
    .update(JSON.stringify(stable(plan)))
    .digest('hex')
    .slice(0, 12)
}

export function meetingDirectory(dataRoot, profileId, date) {
  assertDate(date)
  return join(dataRoot, 'meetings', cleanId(profileId, '配置 ID'), date)
}

async function readState(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function saveState(path, state) {
  await mkdir(join(path, '..'), { recursive: true })
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  await rename(temp, path)
}

function initialState(plan) {
  return {
    schemaVersion: 1,
    profileId: plan.profileId,
    date: plan.date,
    planHash: confirmationToken(plan),
    plan,
    steps: {
      create: { status: 'pending' },
      topics: Object.fromEntries(plan.topics.map((topic) => [topic.key, { status: 'pending' }])),
      notify: { status: 'pending' }
    }
  }
}

function businessOk(result) {
  const code = result?.code ?? result?.resultCode
  return code === undefined || String(code) === '200' || String(code) === '0'
}

function assertBusinessOk(result, label) {
  if (!businessOk(result)) {
    throw new Error(
      `${label} 失败：${result?.message || result?.resultContext || `code=${result?.code ?? result?.resultCode}`}`
    )
  }
}

function meetingIds(result) {
  const response = result?.response ?? result?.data ?? result ?? {}
  const meetingId = response.id ?? response.meetingId
  const enMeetingId = response.enMeetingId
  if (!meetingId || !/^[0-9A-Fa-f]{32}$/.test(String(enMeetingId || ''))) {
    throw new Error('建会结果缺少 meetingId 或 32 位 enMeetingId')
  }
  return { meetingId: String(meetingId), enMeetingId: String(enMeetingId).toUpperCase() }
}

function accountPresent(user, account) {
  if (!user || typeof user !== 'object') {
    return false
  }
  if (!String(user.userId || '').trim()) {
    return false
  }
  return [user.account, user.w3account, user.w3Account, user.employeeNo, user.empNo]
    .filter((value) => value != null && String(value).trim())
    .map((value) => String(value).trim())
    .includes(account)
}

export function droppedAccounts(result, accounts) {
  const users = result?.response?.meetingUsers ?? result?.meetingUsers
  if (!Array.isArray(users)) {
    return { verified: false, dropped: [...accounts] }
  }
  return {
    verified: true,
    dropped: accounts.filter((account) => !users.some((user) => accountPresent(user, account)))
  }
}

function matchesMeetingTime(value, expected) {
  if (typeof value === 'number' || /^\d+$/.test(String(value))) {
    return Number(value) === expected || Number(value) * 1000 === expected
  }
  return (
    typeof value === 'string' &&
    /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) &&
    Date.parse(value) === expected
  )
}

function meetingReceipt(result, createStep, plan) {
  assertBusinessOk(result, '读回会议')
  const info = result?.response ?? result?.data ?? result
  const created = createStep.result?.response ?? createStep.result?.data ?? createStep.result
  const links = info?.jumpUrls
  const getLink = (type) => {
    const entry = Array.isArray(links) ? links.find((item) => item?.type === type) : links?.[type]
    const link = typeof entry === 'string' ? entry : (entry?.value ?? entry?.url)
    return typeof link === 'string' && /^https?:\/\//i.test(link) ? link : null
  }
  const link = getLink('basic') || getLink('summary')
  const number = String(info?.meetingNo ?? '').trim() || String(created?.meetingNo ?? '').trim()
  if (
    String(info?.meetingId ?? info?.id) !== createStep.meetingId ||
    !link ||
    !matchesMeetingTime(info?.meetingStartTime ?? info?.startTime, plan.meeting.create.startTime) ||
    !matchesMeetingTime(info?.meetingEndTime ?? info?.endTime, plan.meeting.create.endTime)
  ) {
    throw new Error(
      `会议 ${createStep.meetingId} 的时间或入会链接未核实，已停止通知。请核对后续跑。`
    )
  }
  return { meetingNo: number || null, joinUrl: link, start: plan.start, end: plan.end }
}

async function perform(state, statePath, step, operation, runner, now) {
  if (step.status === 'completed') {
    return
  }
  if (step.status === 'failed' && operation.kind === 'create' && step.meetingId) {
    throw new Error(
      `会议 ${step.meetingId} 已经创建，但与会人不完整：${step.error}。不要再次建会。`
    )
  }
  if (['in_progress', 'uncertain'].includes(step.status)) {
    throw new Error(`步骤「${operation.label}」上次中断，结果不确定；请先核对 WeLink，不要重复创建`)
  }
  step.status = 'in_progress'
  step.startedAt = now().toISOString()
  delete step.error
  await saveState(statePath, state)

  let result
  try {
    result = await runner(operation)
  } catch (error) {
    step.status = 'uncertain'
    step.error = error.message
    step.uncertainAt = now().toISOString()
    await saveState(statePath, state)
    throw error
  }

  try {
    assertBusinessOk(result, operation.label)
  } catch (error) {
    step.status = 'failed'
    step.error = error.message
    step.failedAt = now().toISOString()
    step.result = result
    await saveState(statePath, state)
    throw error
  }

  try {
    operation.accept?.(result, step)
  } catch (error) {
    step.status = operation.kind === 'create' && step.meetingId ? 'failed' : 'uncertain'
    step.error = error.message
    step.failedAt = now().toISOString()
    step.result = result
    await saveState(statePath, state)
    throw error
  }

  step.status = 'completed'
  step.completedAt = now().toISOString()
  step.result = result
  await saveState(statePath, state)
}

export async function executePlan(
  plan,
  { dataRoot = userDataRoot(), expectedToken, runner, now = () => new Date() } = {}
) {
  const actualToken = confirmationToken(plan)
  if (expectedToken !== actualToken) {
    throw new Error('预览已变化，请重新查看完整预览后再确认')
  }
  if (typeof runner !== 'function') {
    throw new Error('缺少外部操作 runner')
  }
  if (plan.attendees.length !== plan.meeting.create.attendees.length) {
    throw new Error('预览人数和实际提交人数不一致')
  }

  const directory = meetingDirectory(dataRoot, plan.profileId, plan.date)
  const statePath = join(directory, 'state.json')
  await mkdir(directory, { recursive: true })
  const lockPath = join(directory, 'execution.lock')
  try {
    await writeFile(lockPath, String(process.pid), { flag: 'wx' })
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(
        '这场会议已有执行记录锁。请等待当前运行结束；若进程异常退出，先核对进程和 WeLink 结果再恢复。'
      )
    }
    throw error
  }
  try {
    return await executeLocked(plan, actualToken, statePath, runner, now)
  } finally {
    await unlink(lockPath)
  }
}

async function executeLocked(plan, actualToken, statePath, runner, now) {
  let state = await readState(statePath)
  if (!state) {
    state = initialState(plan)
    await saveState(statePath, state)
  } else if (state.planHash !== actualToken) {
    throw new Error('已保存的会议实例与当前预览不同；请不要覆盖，先核对已有执行结果')
  }

  await perform(
    state,
    statePath,
    state.steps.create,
    {
      kind: 'create',
      label: '创建视频会议',
      input: plan.meeting.create,
      accept(result, step) {
        Object.assign(step, meetingIds(result))
        const check = droppedAccounts(result, plan.meeting.create.attendees)
        if (!check.verified || check.dropped.length > 0) {
          const names = plan.attendees
            .filter((person) => check.dropped.includes(person.w3account))
            .map((person) => `${person.name}（${person.w3account}）`)
          throw new Error(
            check.verified
              ? `这些与会人没有进入会议，已停止议题和通知：${names.join('、')}`
              : '建会响应没有与会人列表，无法核对人数，已停止议题和通知'
          )
        }
      }
    },
    runner,
    now
  )

  const meetingId = state.steps.create.meetingId
  const enMeetingId = state.steps.create.enMeetingId
  for (const topic of plan.topics) {
    await perform(
      state,
      statePath,
      state.steps.topics[topic.key],
      {
        kind: 'topic',
        key: topic.key,
        label: `录入议题「${topic.name}」`,
        input: { meetingId, ...topic },
        accept(result, step) {
          const response = result?.response ?? result?.data ?? result ?? {}
          const topicId = response.id ?? response.topicId
          if (!topicId) {
            throw new Error(`议题「${topic.name}」没有返回 topicId`)
          }
          step.topicId = String(topicId)
        }
      },
      runner,
      now
    )
  }

  const minutesUrl = `https://w3.huawei.com/emeeting/#/meeting/minutes/${enMeetingId}`
  if (!state.receipt) {
    state.receipt = meetingReceipt(
      await runner({ kind: 'info', input: { meetingId } }),
      state.steps.create,
      plan
    )
    await saveState(statePath, state)
  }
  const meetingEntry = state.receipt.joinUrl
  const notificationText = plan.notification.previewText.replaceAll(
    '（创建视频会议后生成）',
    () => meetingEntry
  )
  await perform(
    state,
    statePath,
    state.steps.notify,
    {
      kind: 'notify',
      label: `通知群「${plan.notification.groupName}」`,
      input: { groupId: plan.notification.groupId, text: notificationText },
      accept(_result, step) {
        step.text = notificationText
      }
    },
    runner,
    now
  )

  state.minutesUrl = minutesUrl
  state.meetingId = meetingId
  state.enMeetingId = enMeetingId
  state.updatedAt = now().toISOString()
  await saveState(statePath, state)
  return state
}
