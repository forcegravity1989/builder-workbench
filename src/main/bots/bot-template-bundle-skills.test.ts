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
        const draft = { ...makeBot(), name: input.name, ...origin }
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
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('gets the whole welink-meeting skill folder from the BW skill package', async () => {
    const bot = await createBotFromTemplate(deps(root), {
      name: 'WeLink meeting assistant',
      agent: 'claude',
      fromTemplate: { id: 'bw-meeting', skills: ['welink-meeting'] }
    })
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
    const blank = await deps(root).bots.create({ name: 'Blank' })
    expect((await readdir(join(root, blank.folder, 'skills'))).sort()).toEqual([
      'group-history',
      'welink-push'
    ])
    const preamble = buildBotPreamble({ name: 'Blank', agent: 'claude', soul: null, memory: null })
    expect(preamble).toContain('skills/welink-push/SKILL.md')
    expect(preamble).toContain('restore the skill')
    expect(preamble).toContain('读取无需群空间')
    const defaultPush = await readFile(
      join(root, blank.folder, 'skills', 'welink-push', 'SKILL.md'),
      'utf8'
    )
    for (const command of [
      'auth status',
      'onebox node-search',
      'onebox file-upload',
      'onebox file-share-link-get'
    ]) {
      expect(defaultPush).toContain(`welink-cli ${command}`)
    }
    expect(defaultPush).not.toContain('onebox-archive/SKILL.md')
    const script = join(root, blank.folder, 'skills', 'group-history', 'scripts', 'history.mjs')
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
    for (const cue of ['还没提醒', '手动 @', '文件还没发', 'spaceId', '不重复投递', '个人账号']) {
      expect(preamble).toContain(cue)
      expect(botRulesBlock('claude')).toContain(cue)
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
    const push = await readFile(join(directory, 'welink-push', 'SKILL.md'), 'utf8')
    // The gateway returns { success: false, error } on HTTP 409. Preserve the body.
    for (const cue of ['无需再查记忆', 'Unavailable', 'forward']) {
      expect(push).toContain(cue)
      expect(preamble).toContain(cue)
    }
    expect(push.match(/\.PostAsync\(/g)).toHaveLength(1)
    expect(push).not.toMatch(/Invoke-RestMethod|EnsureSuccessStatusCode/)
    expect(push).toContain('$known -ccontains $result.error')
    expect(push).toContain("'MEDIA_PENDING'")
    expect(push).toContain("'MEDIA_SUBMITTED_MENTION_UNCONFIRMED'")
    expect(push).toContain("$code = 'UNKNOWN'")
    for (const cue of [
      '无 CLI',
      '无匹配',
      '重名',
      '复用',
      '/p/',
      '/f/',
      '引用提醒还没确认',
      '访问码'
    ]) {
      expect(push).toContain(cue)
    }
    expect(await readFile(join(directory, 'onebox-archive', 'SKILL.md'), 'utf8')).toContain(
      '文件还没发'
    )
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
      expect(await readFile(push, 'utf8')).toContain('文件还没发')
      await writeFile(push, 'old')
      const interrupted = await mkdtemp(join(root, bot.folder, '.monica-upgrade-'))
      await mkdir(join(interrupted, 'skills', 'welink-push'), { recursive: true })
      await rename(join(skills, 'welink-push'), join(interrupted, 'welink-push'))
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
