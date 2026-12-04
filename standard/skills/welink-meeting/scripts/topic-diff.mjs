#!/usr/bin/env node

import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { changeNotice, diffTopics } from './lib/topics.mjs'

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

async function main() {
  const currentFile = valueAfter(process.argv.slice(2), '--current')
  const desiredFile = valueAfter(process.argv.slice(2), '--desired')
  const subject = valueAfter(process.argv.slice(2), '--subject') || '会议'
  if (!currentFile || !desiredFile) {
    throw new Error(
      '用法: topic-diff.mjs --current <当前.json> --desired <目标.json> [--subject 主题]'
    )
  }
  const current = JSON.parse(await readFile(currentFile, 'utf8'))
  const desired = JSON.parse(await readFile(desiredFile, 'utf8'))
  const diff = diffTopics(current, desired)
  console.log(JSON.stringify({ ...diff, notice: changeNotice(subject, diff) }, null, 2))
  if (!diff.ok) {
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[topics] ${error.message}`)
    process.exitCode = 1
  })
}
