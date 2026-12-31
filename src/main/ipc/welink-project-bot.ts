import { supportsWelinkSmart } from '../../shared/workbench/welink-project-bot'
import { registerWelinkQr } from './welink-qr'
import { ipcMain } from 'electron'
import { join } from 'node:path'
import { PROJECT_BOT_TEMPLATE_ID } from '../../shared/bots/bot-templates'
import type {
  WelinkBindProjectArgs,
  WelinkCredentialsView,
  WelinkProjectBinding
} from '../../shared/workbench/welink-project-bot'
import { botHomeFolder, localBotHomeFilesystem } from '../bots/bot-home'
import {
  readWelinkCredentials,
  saveWelinkCredentials
} from '../bots/welink-gateway/welink-credentials'
import { welinkGatewayService } from '../bots/welink-gateway/welink-gateway-lifecycle'
import {
  readWelinkGroupParallel,
  writeWelinkGroupParallel
} from '../bots/welink-gateway/welink-group-mode'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const BINDING_FILE = 'memory/project-binding.md'
const MEMORY_LINE_PREFIX = '- 绑定项目：'

function requireBot(runtime: OrcaRuntimeService, botId: unknown) {
  if (typeof botId !== 'string' || !botId) {
    throw new Error('botId is required')
  }
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new Error('bot not found')
  }
  return bot
}

function requireProjectBot(runtime: OrcaRuntimeService, botId: unknown) {
  const bot = requireBot(runtime, botId)
  if (bot.templateId !== PROJECT_BOT_TEMPLATE_ID) {
    throw new Error('not a project bot')
  }
  return bot
}

function requireText(value: unknown, field: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${field} is required`)
  }
  return value.trim()
}

/** One optional binding field, trimmed and bounded; absent when the caller sent nothing. */
function optionalField<K extends keyof WelinkProjectBinding>(
  key: K,
  value: unknown,
  max: number
): Partial<Pick<WelinkProjectBinding, K>> {
  if (typeof value !== 'string' || !value.trim()) {
    return {}
  }
  return { [key]: value.trim().slice(0, max) } as Partial<Pick<WelinkProjectBinding, K>>
}

/** The binding file's field lines, in the order written; the skills read these same labels. */
const BINDING_FIELDS = [
  ['name', '名称'],
  ['path', '路径'],
  ['githubRepo', 'GitHub 仓库'],
  ['codehubRepo', 'CodeHub 仓库'],
  ['codehubDomain', 'CodeHub 域名'],
  ['oneboxSpaceId', '云空间 ID'],
  ['boundAt', '绑定时间']
] as const

function bindingField(detail: string, label: string): string | undefined {
  const value = new RegExp(`^- ${label}：(.+)$`, 'm').exec(detail)?.[1]?.trim()
  return value ? value : undefined
}

async function writeBinding(folder: string, binding: WelinkProjectBinding): Promise<void> {
  const fs = localBotHomeFilesystem
  const detail = [
    '# 绑定项目',
    '',
    ...BINDING_FIELDS.flatMap(([key, label]) => {
      const value = binding[key]
      return value ? [`- ${label}：${value}`] : []
    }),
    '',
    '群聊与私聊里关于「本项目」的请求都指这个项目；仓库操作在上述路径内进行。',
    '本文件由 Workbench 在绑定时写入；用户在群里补充了缺失字段后，bot 可直接更新对应字段行。',
    ''
  ].join('\n')
  await fs.makeDirectory(join(folder, 'memory'))
  await fs.writeText(join(folder, BINDING_FILE), detail)

  const memoryPath = join(folder, 'MEMORY.md')
  const line = `${MEMORY_LINE_PREFIX}${binding.name}${binding.path ? `（${binding.path}）` : ''}，详情见 ${BINDING_FILE}`
  const current = (await fs.readText(memoryPath)) ?? '# Memory\n'
  const lines = current.split('\n')
  const existing = lines.findIndex((entry) => entry.startsWith(MEMORY_LINE_PREFIX))
  if (existing !== -1) {
    lines[existing] = line
  } else {
    lines.push(line)
  }
  await fs.writeText(memoryPath, lines.join('\n'))
}

async function readBinding(folder: string): Promise<WelinkProjectBinding | null> {
  const detail = await localBotHomeFilesystem.readText(join(folder, BINDING_FILE))
  if (!detail) {
    return null
  }
  const name = bindingField(detail, '名称')
  if (!name) {
    return null
  }
  const binding: WelinkProjectBinding = {
    name,
    boundAt: bindingField(detail, '绑定时间') ?? ''
  }
  const optional = binding as Record<string, string | undefined>
  for (const [key, label] of BINDING_FIELDS) {
    if (key === 'name' || key === 'boundAt') {
      continue
    }
    const value = bindingField(detail, label)
    if (value) {
      optional[key] = value
    }
  }
  return binding
}

export function registerWelinkProjectBotHandlers(runtime: OrcaRuntimeService): void {
  registerWelinkQr()
  ipcMain.handle(
    'welinkProjectBot:setCredentials',
    async (_event, args: { botId: string; ak: string; sk?: string }) => {
      const bot = requireBot(runtime, args?.botId)
      const ak = requireText(args?.ak, 'ak')
      // No SK in the call means "keep the sealed one": the field never shows the secret to edit in
      // place, so an empty one is an untouched field rather than a request to drop it. Editing the
      // AK alone must not cost the bot its secret.
      const sk = args?.sk?.trim() || readWelinkCredentials(bot.id)?.sk || ''
      if (!sk) {
        throw new Error('sk is required')
      }
      saveWelinkCredentials(bot.id, { ak, sk })
      const service = welinkGatewayService()
      await service?.refreshBot(bot.id)
      return service?.statusFor(bot.id) ?? { state: 'unconfigured' }
    }
  )

  ipcMain.handle('welinkProjectBot:bindProject', async (_event, args: WelinkBindProjectArgs) => {
    const bot = requireProjectBot(runtime, args?.botId)
    const binding: WelinkProjectBinding = {
      name: requireText(args?.name, 'name', 200),
      ...optionalField('path', args?.path, 500),
      ...optionalField('githubRepo', args?.githubRepo, 300),
      ...optionalField('codehubRepo', args?.codehubRepo, 300),
      ...optionalField('codehubDomain', args?.codehubDomain, 200),
      ...optionalField('oneboxSpaceId', args?.oneboxSpaceId, 64),
      boundAt: new Date().toISOString()
    }
    await writeBinding(botHomeFolder(bot), binding)
    return binding
  })

  ipcMain.handle('welinkProjectBot:readBinding', async (_event, args: { botId: string }) => {
    const bot = requireProjectBot(runtime, args?.botId)
    return readBinding(botHomeFolder(bot))
  })

  ipcMain.handle('welinkProjectBot:status', async (_event, args?: { botId?: string }) => {
    const service = welinkGatewayService()
    if (args?.botId) {
      requireBot(runtime, args.botId)
      return service?.statusFor(args.botId) ?? { state: 'unconfigured' }
    }
    return service?.statuses() ?? {}
  })

  ipcMain.handle(
    'welinkProjectBot:credentials',
    async (_event, args: { botId: string }): Promise<WelinkCredentialsView | null> => {
      const bot = requireBot(runtime, args?.botId)
      const sealed = readWelinkCredentials(bot.id)
      // The AK identifies the assistant and is shown so it can be edited; the SK is only reported
      // as sealed or not, and stays in the envelope.
      return sealed ? { ak: sealed.ak, hasSk: Boolean(sealed.sk) } : null
    }
  )

  ipcMain.handle('welinkProjectBot:groupParallel', async (_event, args: { botId: string }) => {
    const bot = requireBot(runtime, args?.botId)
    return readWelinkGroupParallel(bot.id)
  })

  ipcMain.handle(
    'welinkProjectBot:setGroupParallel',
    async (_event, args: { botId: string; parallel: boolean | 'smart' }) => {
      const bot = requireBot(runtime, args?.botId)
      if (typeof args?.parallel !== 'boolean' && args?.parallel !== 'smart') {
        throw new Error('parallel is required')
      }
      if (args.parallel === 'smart' && !supportsWelinkSmart(bot.agent)) {
        throw new Error('Unsupported routing agent')
      }
      writeWelinkGroupParallel(bot.id, args.parallel)
      // The driver reads the mode on each message, so the switch takes effect on the next one
      // without tearing down a connection that is working.
      return args.parallel
    }
  )
}
