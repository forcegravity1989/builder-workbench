#!/usr/bin/env node

import { pathToFileURL } from 'node:url'

import { buildPlan, confirmationToken, executePlan } from './lib/core.mjs'
import { loadProfile } from './lib/storage.mjs'
import { createWelinkRunner } from './lib/welink-runner.mjs'

function valueAfter(args, flag) {
  const index = args.indexOf(flag)
  if (index === -1) {
    return null
  }
  const value = args[index + 1]
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} 缺少值`)
  }
  return value
}

export function parsePrepArgs(args) {
  const profileId = args.find((arg) => !arg.startsWith('--'))
  if (!profileId) {
    throw new Error(
      '用法: prep-command.mjs <配置 ID> [--date YYYY-MM-DD] [--location 房间] [--execute --confirm 确认码]'
    )
  }
  const execute = args.includes('--execute')
  const confirmation = valueAfter(args, '--confirm')
  if (execute && !confirmation) {
    throw new Error('执行外部操作必须同时提供 --confirm <预览确认码>')
  }
  if (!execute && confirmation) {
    throw new Error('--confirm 只与 --execute 一起使用')
  }
  return {
    profileId,
    date: valueAfter(args, '--date'),
    location: valueAfter(args, '--location'),
    execute,
    confirmation
  }
}

function localTime(iso) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(iso))
}

export function previewDocument(profile, options = {}) {
  const plan = buildPlan(profile, options)
  const token = confirmationToken(plan)
  const attendeeLines = plan.attendees
    .map((person) => `- ${person.name}（${person.w3account}）`)
    .join('\n')
  const topicLines = plan.topics
    .map((topic, index) => `${index + 1}. ${topic.name}（${topic.category}）`)
    .join('\n')
  const location = plan.location
    ? `\n- 会议室：${plan.location}（只写入本次记录和群通知，不写入会议创建参数）`
    : ''
  return `# ${plan.profileName} · 执行预览

- 日期：${plan.date}
- 时间：${localTime(plan.start)}–${localTime(plan.end)}${location}
- 将加入会议：${plan.attendees.length} 人
- AI 听：创建视频会议时默认开启，没有单独开关

## 与会人
${attendeeLines}

## 固定议题
${topicLines}

## 群通知
目标：${plan.notification.groupName}

${plan.notification.previewText}

## 确认后执行
创建视频会议 → 录入 ${plan.topics.length} 个固定议题 → 发送群通知。
建会响应里少人就停止，不继续议题和通知，也不再订一场。
每步完成后立即保存；中断后续跑只做未完成的步骤。限流会等待后重试。

确认码：${token}
`
}

async function main() {
  const options = parsePrepArgs(process.argv.slice(2))
  const profile = await loadProfile(options.profileId)
  const planOptions = { date: options.date, location: options.location }
  if (!options.execute) {
    console.log(previewDocument(profile, planOptions))
    return
  }
  const plan = buildPlan(profile, planOptions)
  const state = await executePlan(plan, {
    expectedToken: options.confirmation,
    runner: createWelinkRunner()
  })
  console.log(JSON.stringify({ ok: true, meetingId: state.meetingId, state }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[prep] ${error.message}`)
    process.exitCode = 1
  })
}
