#!/usr/bin/env node

import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { createHash } from 'node:crypto'

import { validateProfile } from './lib/core.mjs'
import { saveProfile } from './lib/storage.mjs'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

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

function profileToken(profile) {
  return createHash('sha256')
    .update(JSON.stringify(stable(profile)))
    .digest('hex')
    .slice(0, 12)
}

export function profilePreview(profile) {
  validateProfile(profile, { allowDraft: true })
  const ready = profile.attendees.filter((person) => String(person.w3account || '').trim())
  const blocked = profile.attendees.filter((person) => !String(person.w3account || '').trim())
  const attendees = profile.attendees
    .map((person) => {
      const account = String(person.w3account || '').trim()
      return account
        ? `- ${person.name}（${account}）`
        : `- ${person.name}：没有 w3account，不会加入会议`
    })
    .join('\n')
  const topics = profile.topics
    .map((topic, index) => `${index + 1}. ${topic.name}（${topic.category}）`)
    .join('\n')
  const token = profileToken(profile)
  return `# ${profile.name} · 配置预览

- 配置 ID：${profile.id}
- 会议主题：${profile.subject}
- 周期：每${WEEKDAYS[profile.recurrence.weekday]} ${profile.recurrence.startTime}–${profile.recurrence.endTime}
- 通知群：${profile.notification.groupName || '未填写'}
- 将加入会议：${ready.length} 人
- 被拦住：${blocked.length} 人
- 会议室不写进这个配置；订会时另说

## 与会人
${attendees}

## 固定议题
${topics}

## 纪要模板
${profile.minutes?.template || '未固化。一场真实纪要确认正确后再保存。'}

保存位置：~/.workbench/welink-meeting/profiles/${profile.id}.json
确认码：${token}
`
}

export function parseProfileArgs(args) {
  const file = args.find((arg) => !arg.startsWith('--'))
  if (!file) {
    throw new Error('用法: profile-command.mjs <profile.json> [--save --confirm 确认码]')
  }
  const save = args.includes('--save')
  const index = args.indexOf('--confirm')
  const confirmation = index !== -1 ? args[index + 1] : null
  if (confirmation != null && confirmation.startsWith('--')) {
    throw new Error('--confirm 缺少值')
  }
  if (save && !confirmation) {
    throw new Error('保存配置必须同时提供 --confirm <配置确认码>')
  }
  if (!save && confirmation) {
    throw new Error('--confirm 只与 --save 一起使用')
  }
  return { file, save, confirmation }
}

export async function saveConfirmedProfile(profile, { dataRoot, expectedToken } = {}) {
  const token = profileToken(profile)
  if (expectedToken !== token) {
    throw new Error('配置预览已变化，请重新查看完整配置后再确认保存')
  }
  return saveProfile(profile, { dataRoot })
}

async function main() {
  const args = parseProfileArgs(process.argv.slice(2))
  const profile = JSON.parse(await readFile(args.file, 'utf8'))
  if (!args.save) {
    console.log(profilePreview(profile))
    return
  }
  const path = await saveConfirmedProfile(profile, { expectedToken: args.confirmation })
  console.log(JSON.stringify({ ok: true, path, status: profile.status || 'active' }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[profile] ${error.message}`)
    process.exitCode = 1
  })
}
