import { mkdir, writeFile, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises'
import { writeFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { botRulesBlock, buildBotPreamble } from './bot-preamble'
import history from '../../shared/workbench/bot-skill-digests.json'
import { localBotHomeFilesystem as fs } from './bot-home'
import { allocateBotHome } from './bot-home-workspace'
import { botTemplate } from '../../shared/bots/bot-templates'
import { createBotFromTemplate, type BotTemplateCreateDeps } from './bot-template-create'
import { digestSkillTree } from './bot-skill-copy-tree'
import * as gatewayPaths from './welink-gateway/welink-gateway-paths'
import {
  readWelinkGroupParallel,
  writeWelinkGroupParallel
} from './welink-gateway/welink-group-mode'
import { upgradeBundleSkills } from './bot-template-upgrade'

function makeBot(): Bot {
  return {
    id: 'bot-1',
    name: 'WeLink meeting assistant',
    hostId: 'local',
    folder: 'bw-welink-meeting',
    folderWorkspaceId: 'fw-1',
    agent: 'claude',
    avatar: null,
    paused: false,
    permissionMode: 'ask',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function deps(root: string): BotTemplateCreateDeps {
  return {
    bots: {
      create: async (input, origin) => {
        const draft = { ...makeBot(), agent: input.agent ?? 'claude', name: input.name, ...origin }
        const home = await allocateBotHome(
          {
            filesystem: fs,
            botsRoot: () => root,
            createFolderWorkspace: vi.fn().mockResolvedValue({ id: 'fw-1' })
          },
          {
            getProjectGroups: () => [],
            createProjectGroup: vi.fn().mockReturnValue({ id: 'bots' })
          },
          draft,
          input
        )
        return { ...draft, ...home }
      },
      delete: async () => ({ deleted: true })
    },
    filesystem: fs,
    botsRoot: () => root,
    createPausedSchedule: async () => {}
  }
}

describe('bots made from Workbench templates', () => {
  let root: string

  beforeEach(async () => {
    vi.stubEnv('WORKBENCH_SHELL', '1')
    root = await mkdtemp(join(tmpdir(), 'orca-bot-template-'))
    vi.spyOn(gatewayPaths, 'welinkGatewayFolder').mockReturnValue(join(root, 'gateway'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('gets the whole welink-meeting skill folder from the BW skill package', async () => {
    const bot = await createBotFromTemplate(deps(root), {
      name: 'WeLink meeting assistant',
      agent: 'claude',
      fromTemplate: { id: 'bw-meeting', skills: ['welink-meeting'] }
    })
    expect(readWelinkGroupParallel(bot.id)).toBe('smart')
    const skill = join(root, bot.folder, 'skills', 'welink-meeting')

    expect(await readFile(join(skill, 'SKILL.md'), 'utf8')).toContain('name: welink-meeting')
    // The references the first session must read ship with the folder, not as bare SKILL.md text.
    expect(await readFile(join(skill, 'references', 'meeting-preparation.md'), 'utf8')).toContain(
      '预订与恢复'
    )
    expect(await readFile(join(skill, 'scripts', 'prep-command.mjs'), 'utf8')).toContain(
      'w3account'
    )
    expect(
      await readFile(join(skill, 'scripts', 'room', 'book_metting_room.py'), 'utf8')
    ).toContain('book_metting_room')
  })

  it('installs all seven project skills without the meeting or workflow skills', async () => {
    writeWelinkGroupParallel('existing-parallel', true)
    writeWelinkGroupParallel('existing-serial', true)
    writeWelinkGroupParallel('existing-serial', false)
    const other = await deps(root).bots.create({ name: 'Other', agent: 'grok' })
    expect(readWelinkGroupParallel(other.id)).toBe(false)
    const blank = await deps(root).bots.create({ name: 'Blank' })
    expect(readWelinkGroupParallel(blank.id)).toBe('smart')
    expect(readWelinkGroupParallel('legacy-without-file')).toBe(false)
    expect(readWelinkGroupParallel('existing-serial')).toBe(false)
    expect(readWelinkGroupParallel('existing-parallel')).toBe(true)
    expect((await readdir(join(root, blank.folder, 'skills'))).sort()).toEqual([
      'group-history',
      'welink-push'
    ])
    const preamble = buildBotPreamble({ name: 'Blank', agent: 'claude', soul: null, memory: null })
    for (const entry of [preamble, botRulesBlock('claude')]) {
      expect(entry).toContain('skills/welink-push/SKILL.md')
      expect(entry).toContain('skills/group-history/SKILL.md')
      expect(entry).toContain('恢复技能')
      expect(entry).toContain('读取无需群空间')
      expect(entry).toContain('个人账号')
      expect(entry).toContain('welink-cli')
      expect(entry).toContain('已有附图约定时无需用户本轮重述')
      expect(entry).toContain('无论是否已获授权')
      expect(entry).toContain('node skills/welink-push/scripts/send-media.mjs --check')
      expect(entry).toContain('只查到端口或 PID 时不能运行发送命令')
      expect(entry).toContain('--assistant 填系统提示 Your name is 后的助手全名')
      expect(entry).toContain('主动附带时正常回答文字')
      expect(entry).toContain('附件未发送')
      expect(entry).toContain('个人 OneBox')
      expect(entry).toContain('不用推送工具另发，不输出 NO_REPLY')
      expect(entry).toContain('--allow-visitor-view')
      expect(entry).toContain('仅群成员可见')
      expect(entry).toContain('群外访客')
      expect(entry).toContain('是否可以发到本群并 @ 对方')
      expect(entry).toContain('--caption "<配文原文>"')
      expect(entry).toContain('不上传、不改权、不调用发送命令')
      expect(entry).toContain('仅 SUBMITTED 或 MEDIA_SUBMITTED_MENTION_UNCONFIRMED')
      expect(entry).toContain('不重复投递')
      expect(entry).not.toMatch(/atAccountList|\/group-space|history\.mjs|X-Monica-Push/)
    }
    const blankSkills = join(root, blank.folder, 'skills')
    const pushDir = join(blankSkills, 'welink-push')
    const defaultPush = await readFile(join(pushDir, 'SKILL.md'), 'utf8')
    expect(defaultPush).toContain('scripts/send-media.mjs --check')
    expect(defaultPush).toContain('--allow-visitor-view')
    expect(defaultPush).toContain('CONSENT_REQUIRED')
    expect(defaultPush).toContain('`SHARE_UNCONFIRMED` 表示尚未向会话提交')
    expect(defaultPush).toContain('不承诺直接补发')
    expect(defaultPush).toContain('还需收件人确认')
    expect(defaultPush).toContain('Get-Process -Id <进程号>')
    const resolver = 'scripts/resolve-member.mjs'
    expect(defaultPush).toContain(resolver)
    expect(await readFile(join(pushDir, resolver), 'utf8')).toContain('query-group-member')
    const shared = 'references/shared/welink-group-space.md'
    expect(defaultPush).toContain(`](${shared})`)
    const upload = await readFile(join(pushDir, shared), 'utf8')
    expect(upload).toContain('POST /group-space')
    expect(upload).toContain('文件还没发')
    expect(upload).toContain('spaceId')
    for (const command of [
      'auth status',
      'onebox node-search',
      'onebox file-upload',
      'onebox file-share-link-get'
    ]) {
      expect(upload).toContain(`welink-cli ${command}`)
    }
    expect(defaultPush).not.toContain('onebox-archive/SKILL.md')
    expect(defaultPush).toContain('skills/group-history/SKILL.md')
    for (const cue of ['无需再查记忆', 'Unavailable', '还没提醒', '手动 @', '引用提醒还没确认']) {
      expect(defaultPush).toContain(cue)
    }
    // A 409 still carries the gateway's delivery status. Read the installed sender, not the prompt.
    expect(defaultPush).toContain('scripts/push.ps1')
    const sender = await readFile(join(pushDir, 'scripts', 'push.ps1'), 'utf8')
    expect(sender.match(/\.PostAsync\(/g)).toHaveLength(1)
    expect(sender).not.toMatch(/Invoke-RestMethod|EnsureSuccessStatusCode/)
    expect(sender).toContain('$known -ccontains $result.error')
    expect(sender).toContain("'MEDIA_PENDING'")
    expect(sender).toContain("'MEDIA_SUBMITTED_MENTION_UNCONFIRMED'")
    expect(sender).toContain("$code = 'UNKNOWN'")
    const historyDir = join(blankSkills, 'group-history')
    expect(await readFile(join(historyDir, 'SKILL.md'), 'utf8')).toContain('history.mjs forward')
    const script = join(historyDir, 'scripts', 'history.mjs')
    const { history: query, forward } = await import(/* @vite-ignore */ pathToFileURL(script).href)
    const group = '9876543210987654321'
    const content =
      '/:um_begin{https://clouddrive.huawei.com/f/demo|File|3|a.txt||;;testToken|md5:900150983cd24fb0d6963f7d28e17f72}/:um_end'
    const raw = JSON.stringify({
      resultCode: 0,
      respData: {
        chatInfo: [
          { groupId: group, msgId: group, sender: 'human', atAccountList: ['target'], content },
          { groupId: '42', msgId: '1', content: 'other' }
        ]
      }
    }).replaceAll(`"${group}"`, group)
    expect(query([group], () => raw).messages).toEqual([
      { msgId: group, sender: 'human', atAccountList: ['target'], text: '[附件1 a.txt]' }
    ])
    const args = [group, 'latest', group, '1']
    const submitted: string[] = []
    const request = async (_url: string, init: RequestInit) => {
      submitted.push(init.method!)
      if (init.method === 'HEAD') {
        return new Response(null, { status: 204, headers: { 'X-Monica-Push': '1' } })
      }
      expect(JSON.parse(String(init.body))).toEqual({
        assistant: 'new',
        groupId: group,
        text: content,
        atAccountList: ['target']
      })
      return Response.json({ success: true })
    }
    await expect(forward([...args, 'new', 'target'], () => raw, request)).resolves.toEqual({
      success: true
    })
    await expect(
      forward(
        [...args, 'new'],
        () => raw,
        async () => new Response()
      )
    ).rejects.toThrow('网关不可用')
    await expect(forward([group, 'latest', '1', '1', 'new'], () => raw, request)).rejects.toThrow()
    expect(submitted).toEqual(['HEAD', 'POST'])
    const variant = content
      .replace('clouddrive.huawei.com', 'CloudDrive.HUAWEI.com:443')
      .replace('a.txt', '预算{乙}📎.txt')
      .replace('|3|', '|67108865|')
    const mixed = () => raw.replace(content, content + variant)
    for (const bad of [
      '/p/demo',
      '/F/demo',
      '/f/demo?x=1',
      '/f/demo#x',
      '/f/../demo',
      '/f/demo/'
    ]) {
      expect(query([group], () => raw.replace('/f/demo', bad)).messages[0].text).toContain('不可用')
    }
    expect(query([group], mixed).messages[0].text).toContain('[附件2 预算{乙}📎.txt]')
    const second = [group, 'latest', group, '2']
    expect(() => query(second, mixed)).toThrow('64 MiB')
    await expect(
      forward([...second, 'new'], mixed, async (_url: string, init: RequestInit) => {
        if (init.method === 'HEAD') {
          return new Response(null, { status: 204, headers: { 'X-Monica-Push': '1' } })
        }
        expect(JSON.parse(String(init.body)).text).toBe(variant)
        return Response.json({ success: true })
      })
    ).resolves.toEqual({ success: true })
    await expect(forward([...args, 'new', 'a@b'], () => raw, request)).rejects.toThrow('参数')
    expect(submitted).toEqual(['HEAD', 'POST'])
    for (const invalid of ['expire: 1', ' MD5:bad', 'objectId: abc']) {
      expect(
        query([group], () => raw.replace('md5:', `${invalid};md5:`)).messages[0].text
      ).toContain('不可用')
    }
    const image = content.replace('|File|', '|Img|')
    const captionArgs = [...args, 'new', '--caption', '周五发布']
    await expect(forward(captionArgs, () => raw, request)).rejects.toThrow('仅图片')
    const imageHistory = () => raw.replace(content, image)
    await expect(
      forward([...args, 'new', '--caption', '/:um_begin{'], imageHistory, request)
    ).rejects.toThrow('配文格式')
    const calls: string[] = []
    await expect(
      forward(captionArgs, imageHistory, async (_url: string, init: RequestInit) => {
        calls.push(String(init.method))
        if (init.method === 'HEAD') {
          return new Response(null, { status: 204, headers: { 'X-Monica-Push': '1' } })
        }
        expect(JSON.parse(String(init.body))).toEqual({
          assistant: 'new',
          groupId: group,
          text: `周五发布${image}`
        })
        return Response.json({ success: true })
      })
    ).resolves.toEqual({ success: true })
    expect(calls).toEqual(['HEAD', 'POST'])
    let dir = ''
    let bytes = 'bad'
    const run = (command: string[]) => {
      if (command[0] === 'im') {
        return raw
      }
      dir = command[5]
      writeFileSync(join(dir, 'a.txt'), bytes)
      return ''
    }
    expect(() => query(args, run)).toThrow('下载或校验失败')
    expect(existsSync(dir)).toBe(false)
    bytes = 'abc'
    try {
      expect(query(args, run)).toEqual({ path: join(dir, 'a.txt'), size: 3, md5: '已核对' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    await rm(join(root, blank.folder, 'skills', 'welink-push'), { recursive: true })
    await upgradeBundleSkills(blank, root)
    expect(await readdir(join(root, blank.folder, 'skills'))).toEqual(['group-history'])
    const skills = [
      'project-bot-conduct',
      'codehub-issues',
      'github-issues',
      'group-history',
      'onebox-archive',
      'repo-research',
      'welink-push'
    ]
    expect(botTemplate('bw-project-bot')?.skills).toEqual(
      skills.filter((skill) => !['group-history', 'welink-push'].includes(skill))
    )
    const bot = await createBotFromTemplate(deps(root), {
      name: 'Project assistant',
      agent: 'claude',
      fromTemplate: { id: 'bw-project-bot', skills }
    })
    const directory = join(root, bot.folder, 'skills')
    expect((await readdir(directory)).sort()).toEqual([...skills].sort())
    expect(await readFile(join(directory, 'welink-push', 'SKILL.md'), 'utf8')).toBe(defaultPush)
    const archive = join(directory, 'onebox-archive')
    expect(await readFile(join(archive, 'SKILL.md'), 'utf8')).toContain(`](${shared})`)
    expect(await readFile(join(archive, shared), 'utf8')).toBe(upload)
    for (const skill of skills) {
      expect(await readFile(join(directory, skill, 'SKILL.md'), 'utf8')).toContain(`name: ${skill}`)
    }
  })

  it('seeds old homes once and preserves custom skills and subsequent deletions', async () => {
    const bot = makeBot()
    const home = join(root, bot.folder)
    await mkdir(home)
    await upgradeBundleSkills({ ...bot, importedFrom: { app: 'export', path: 'source' } }, root)
    expect(await readdir(home)).toEqual([])
    await Promise.all([upgradeBundleSkills(bot, root), upgradeBundleSkills(bot, root)])
    const skills = join(home, 'skills')
    expect((await readdir(skills)).sort()).toEqual(['group-history', 'welink-push'])
    await rm(skills, { recursive: true })
    await upgradeBundleSkills(bot, root)
    await expect(readdir(skills)).rejects.toMatchObject({ code: 'ENOENT' })

    const project = { ...bot, folder: 'project', templateId: 'bw-project-bot' }
    const path = join(root, project.folder, 'skills')
    await mkdir(join(path, 'group-history'), { recursive: true })
    const custom = join(path, 'group-history', 'SKILL.md')
    await writeFile(custom, 'custom')
    await upgradeBundleSkills(project, root)
    expect(await readFile(custom, 'utf8')).toBe('custom')
    expect(await readFile(join(path, 'welink-push', 'SKILL.md'), 'utf8')).toContain(
      'name: welink-push'
    )
    expect((await readdir(path)).sort()).toEqual(['group-history', 'welink-push'])
  })

  it('refreshes only intact older template skills before concurrent launches', async () => {
    const bot = { ...makeBot(), templateId: 'bw-project-bot' }
    const skills = join(root, bot.folder, 'skills')
    const topics = ['welink-push', 'group-history', 'project-bot-conduct'] as const
    const previous = { ...history }
    try {
      for (const topic of topics) {
        const path = join(skills, topic)
        await mkdir(path, { recursive: true })
        await writeFile(join(path, 'SKILL.md'), 'old')
        const tree = await digestSkillTree(path, { allowSkippedLinks: false })
        if (tree.status !== 'ok') {
          throw new Error(tree.status)
        }
        history[topic] = [tree.digest, ...previous[topic]]
      }
      await mkdir(join(skills, 'group-history', 'extra'))
      await writeFile(join(skills, 'project-bot-conduct', 'SKILL.md'), 'custom')
      const push = join(skills, 'welink-push', 'SKILL.md')
      await upgradeBundleSkills(makeBot(), root)
      expect(await readFile(push, 'utf8')).toContain('references/shared/welink-group-space.md')
      expect(await readFile(join(skills, 'welink-push', 'scripts', 'push.ps1'), 'utf8')).toContain(
        'X-Monica-Push'
      )
      const installed = join(skills, 'welink-push', 'scripts', 'send-media.mjs')
      const { sendMedia } = await import(/* @vite-ignore */ pathToFileURL(installed).href)
      expect(await sendMedia(['--check'], { run: () => ({ status: 1 }) })).toBe('CLI_UNAVAILABLE')
      const args = ['--assistant', bot.name, '--private', '--path', join(root, 'sample.png')]
      expect(await sendMedia(args, { run: () => ({ status: 1 }) })).toBe('CONSENT_REQUIRED')
      // Simulate an interruption with the new tree staged and the intact old tree backed up.
      const interrupted = await mkdtemp(join(root, bot.folder, '.monica-upgrade-'))
      await mkdir(join(interrupted, 'skills'))
      await rename(join(skills, 'welink-push'), join(interrupted, 'skills', 'welink-push'))
      await mkdir(join(interrupted, 'welink-push'))
      await writeFile(join(interrupted, 'welink-push', 'SKILL.md'), 'old')
      await Promise.all([upgradeBundleSkills(bot, root), upgradeBundleSkills(bot, root)])
      expect(await readFile(push, 'utf8')).toContain('name: welink-push')
      expect(await readFile(join(skills, 'project-bot-conduct', 'SKILL.md'), 'utf8')).toBe('custom')
      expect(await readFile(join(skills, 'group-history', 'SKILL.md'), 'utf8')).toBe('old')
      expect((await readdir(skills)).sort()).toEqual([...topics].sort())
      expect(await readdir(interrupted)).toEqual(['skills'])
    } finally {
      Object.assign(history, previous)
    }
  })

  it('installs nothing the owner unticked', async () => {
    const bot = await createBotFromTemplate(deps(root), {
      name: 'WeLink meeting assistant',
      agent: 'claude',
      fromTemplate: { id: 'bw-meeting', skills: [] }
    })
    expect((await readdir(join(root, bot.folder, 'skills'))).sort()).toEqual([
      'group-history',
      'welink-push'
    ])
  })

  it('installs the standalone review skill without creating a schedule', async () => {
    const createDeps = deps(root)
    const createPausedSchedule = vi.spyOn(createDeps, 'createPausedSchedule')
    const bot = await createBotFromTemplate(createDeps, {
      name: 'Pull request review',
      agent: 'claude',
      fromTemplate: { id: 'bw-pr-review', skills: ['workbench-pr-review'] }
    })

    const skill = await readFile(
      join(root, bot.folder, 'skills', 'workbench-pr-review', 'SKILL.md'),
      'utf8'
    )
    expect(skill).toContain('gh pr comment')
    expect(skill).toContain('codehub-cli mr review create')
    expect(createPausedSchedule).not.toHaveBeenCalled()
  })
})
