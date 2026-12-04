#!/usr/bin/env node
// 在用户已登录的浏览器页面里读写 eMeeting 纪要草稿。只写草稿，不发送。
import { readFileSync } from 'node:fs'
import process from 'node:process'

import { evaluate, getJson } from './lib/cdp.mjs'
import { minutesToken } from './lib/minutes.mjs'

const args = process.argv.slice(2)
const confirmIndex = args.indexOf('--confirm')
const confirm = confirmIndex !== -1 ? args[confirmIndex + 1] : null
const positional = args.filter((arg, index) => {
  if (arg === '--confirm') {
    return false
  }
  if (confirmIndex !== -1 && index === confirmIndex + 1) {
    return false
  }
  return !arg.startsWith('--')
})
const [port, command, target, payloadFile] = positional
if (!port || !command || !target) {
  console.error(
    '用法: node emeeting-minutes.mjs <调试端口> <read|topics|write> <URL|32位enMeetingId> [payload.json]'
  )
  process.exit(2)
}

const enMeetingId = (() => {
  const match = String(target).match(/(?:^|[^0-9A-Fa-f])([0-9A-Fa-f]{32})(?![0-9A-Fa-f])/)
  if (match) {
    return match[1].toUpperCase()
  }
  if (/[0-9A-Fa-f]{64}/.test(String(target))) {
    console.error('这是 64 位 ID，不是纪要要用的 32 位 enMeetingId。用建会当时保存的那一个。')
  } else {
    console.error(`无法从「${target}」解析 32 位 enMeetingId`)
  }
  process.exit(1)
})()

const pageUrl = `https://w3.huawei.com/emeeting/#/meeting/minutes/${enMeetingId}`
const api = '/emeeting/server/api'

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function openMinutesPage() {
  const tab = await getJson(
    `http://127.0.0.1:${port}`,
    `/json/new?${encodeURIComponent(pageUrl)}`,
    {
      method: 'PUT'
    }
  )
  await sleep(3000)
  return tab.id
}

async function run(targetId, body) {
  const raw = await evaluate(port, targetId, `(async () => { ${body} })()`)
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }
  return raw
}

function loadDraft() {
  if (!payloadFile) {
    throw new Error('write 需要 payload.json')
  }
  return JSON.parse(readFileSync(payloadFile, 'utf8'))
}

function readableDraft(plan) {
  const text = (html) =>
    String(html || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const lines = [`会议级：${text(plan.main) || '（无）'}`]
  for (const topic of plan.topics || []) {
    lines.push(`议题 ${topic.topicId}：${text(topic.html) || '（无）'}`)
  }
  return lines.join('\n')
}

async function writeDraft(targetId, plan) {
  const items = []
  if (plan.main != null) {
    items.push({ html: plan.main, topicId: null })
  }
  for (const topic of plan.topics || []) {
    items.push({ html: topic.html, topicId: topic.topicId })
  }
  if (!items.length) {
    throw new Error('payload 里没有 main 或 topics')
  }
  const results = []
  for (const item of items) {
    const vo = {
      content: item.html,
      plaintext: String(item.html)
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
      meetingId: enMeetingId
    }
    if (item.topicId != null) {
      vo.topicId = item.topicId
    }
    const body = JSON.stringify({
      meetingId: enMeetingId,
      meetingTextSummaryVo: vo,
      saveHistory: false
    })
    const out = await run(
      targetId,
      `const r = await fetch("${api}/meeting/v1/addMeetingSummryText", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: ${JSON.stringify(body)},
        credentials: "include"
      });
      return JSON.stringify(await r.json());`
    )
    results.push({
      topicId: item.topicId,
      code: out?.code,
      message: out?.message,
      ok: out?.code === 200
    })
  }
  return results
}

if (command === 'write' && !confirm) {
  const plan = loadDraft()
  console.log(
    `# 纪要草稿预览\n\n目标会议：${enMeetingId}\n\n${readableDraft(plan)}\n\n只写草稿，不发送。\n确认码：${minutesToken(enMeetingId, plan)}\n`
  )
  process.exit(0)
}
if (command === 'write') {
  const plan = loadDraft()
  const token = minutesToken(enMeetingId, plan)
  if (confirm !== token) {
    console.error('纪要预览已变化，请重新查看全文后再确认')
    process.exit(1)
  }
}

const tabId = await openMinutesPage()
try {
  const href = await evaluate(port, tabId, 'location.href')
  if (typeof href === 'string' && /login|sso/i.test(href)) {
    throw new Error(
      '页面还在登录。请在刚打开的窗口完成登录，然后用同一条命令再运行。窗口保持打开。'
    )
  }
  if (command === 'write') {
    const results = await writeDraft(tabId, loadDraft())
    console.log(JSON.stringify({ enMeetingId, results }, null, 2))
    if (results.some((item) => !item.ok)) {
      process.exitCode = 1
    }
  } else if (command === 'topics') {
    const data = await run(
      tabId,
      `const r = await fetch("${api}/v1/meeting/${enMeetingId}/topic/list", { credentials: "include" });
       const j = await r.json();
       return JSON.stringify((j.response || []).map((topic) => ({
         topicId: topic.id,
         name: topic.name,
         category: topic.topicCategory
       })));`
    )
    console.log(JSON.stringify({ enMeetingId, data }, null, 2))
  } else if (command === 'read') {
    const data = await run(
      tabId,
      `const r = await fetch("${api}/meeting/v1/getMeetingSummryText/${enMeetingId}", { credentials: "include" });
       const j = await r.json();
       return JSON.stringify(j.response || j);`
    )
    console.log(JSON.stringify({ enMeetingId, data }, null, 2))
  } else {
    throw new Error(`未知命令 ${command}`)
  }
} catch (error) {
  console.error(String(error?.message ?? error))
  console.error('浏览器窗口保持打开，供登录或手动发送纪要。')
  process.exitCode = 1
}
