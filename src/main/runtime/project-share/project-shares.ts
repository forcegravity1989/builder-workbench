import { ProjectDenied } from './project-files'
import type {
  RuntimeAccessAuditEntry,
  RuntimeAccessAuditResult
} from '../../../shared/remote-runtime/host-catalog/runtime-access-grants'
import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  ProjectEdit,
  ProjectGrant,
  ProjectSettings,
  ProjectResult
} from '../../../shared/project-share'
import { ProjectSandbox, validateRoot, overlaps } from './project-sandbox'

type Grant = ProjectGrant & { digest: string; parent: string; identity: string }
function hash(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

export class ProjectShares {
  private readonly file: string
  private readonly running = new Map<string, ProjectSandbox>()
  private grants: Grant[] = []
  private readonly closing = new Map<string, Promise<void>>()
  private key(grant: Pick<Grant, 'deviceId' | 'root'>): string {
    return JSON.stringify([grant.deviceId, grant.root.toLowerCase()])
  }
  private retire(box: ProjectSandbox, grant: Grant): void {
    const key = this.key(grant)
    const done = box.stop()
    this.closing.set(key, done)
    void done.then(
      () => {
        this.closing.delete(key)
        this.audit('shutdown', grant)
      },
      () => {
        this.audit('shutdown', grant, 'error')
        console.warn('Project sandbox shutdown not confirmed')
      }
    )
  }
  private loaded = false
  private revision = 0
  private generation = 0
  constructor(
    private readonly data: string,
    private readonly record: (entry: RuntimeAccessAuditEntry) => void
  ) {
    this.file = join(data, 'project-shares.json')
  }

  private audit(
    action: string,
    grant: Partial<ProjectGrant>,
    result: RuntimeAccessAuditResult = 'allowed',
    program?: string
  ): void {
    const mode = grant.mode === 'full' ? '完全访问' : grant.mode === 'read' ? '只读' : ''
    const tool =
      program && ['shell', 'codex', 'claude', 'cursor', 'dsh'].includes(program) ? program : ''
    const project = grant.root
      ? `${basename(grant.root)} #${hash(grant.root.toLowerCase()).slice(0, 10)}`
      : ''
    this.record({
      at: Date.now(),
      requestId: randomUUID(),
      deviceId: grant.deviceId ?? 'local',
      accessMode: grant.mode === 'full' ? 'full' : 'team-read',
      method: `project.${action}`,
      result,
      sourceWorkspace: [project, mode, tool].filter(Boolean).join(' · ') || undefined
    })
  }

  private load(): void {
    if (this.loaded) {
      return
    }
    if (existsSync(this.file)) {
      const rows: Grant[] = JSON.parse(readFileSync(this.file, 'utf8'))
      if (
        !Array.isArray(rows) ||
        rows.some((row) => !['read', 'full'].includes(row.mode) || !row.digest || !row.identity)
      ) {
        throw new Error('项目授权记录损坏')
      }
      this.grants = rows
    }
    this.loaded = true
  }

  private save(next: Grant[], reason = 'replace'): void {
    const tmp = `${this.file}.${randomUUID()}`
    this.revision++
    for (const [id, box] of this.running) {
      if (!next.some((g) => g.id === id)) {
        this.running.delete(id)
        this.retire(
          box,
          this.grants.find((g) => g.id === id)!
        )
      }
    }
    writeFileSync(tmp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, this.file)
    const previous = this.grants
    this.grants = next
    for (const g of previous) {
      if (!next.includes(g)) {
        this.audit(reason, g)
      }
    }
    for (const g of next) {
      if (!previous.includes(g)) {
        this.audit('grant', g)
      }
    }
  }
  revoke(device: string): void {
    this.load()
    const next = this.grants.filter((g) => g.deviceId !== device && g.parent !== device)
    if (next.length !== this.grants.length) {
      this.save(next, 'revoke')
    }
  }
  stop(): void {
    this.generation++
    this.revision++
    for (const [id, box] of this.running) {
      this.retire(
        box,
        this.grants.find((g) => g.id === id)!
      )
    }
    this.running.clear()
  }

  async edit(
    edit: ProjectEdit,
    parentFor: (device: string) => string | undefined
  ): Promise<ProjectSettings> {
    try {
      return await this.applyEdit(edit, parentFor)
    } catch (error) {
      if (edit.action !== 'list') {
        this.audit(
          edit.action,
          edit.action === 'remove' ? (this.grants.find((g) => g.id === edit.id) ?? {}) : edit,
          'error'
        )
      }
      throw error
    }
  }
  private async applyEdit(
    edit: ProjectEdit,
    parentFor: (device: string) => string | undefined
  ): Promise<ProjectSettings> {
    this.load()
    let code: string | undefined
    const affected = this.grants.filter(
      (g) =>
        (edit.action === 'remove' && g.id === edit.id) ||
        (edit.action === 'stop' && g.root === edit.root)
    )
    if (edit.action === 'stop') {
      this.save(
        this.grants.filter((g) => g.root !== edit.root),
        'stop'
      )
    }
    if (edit.action === 'remove') {
      this.save(
        this.grants.filter((g) => g.id !== edit.id),
        'remove'
      )
    }
    if (edit.action === 'grant') {
      const { deviceId, mode } = edit
      if (!['read', 'full'].includes(mode)) {
        throw new Error('无效权限')
      }
      const { root, identity } = validateRoot(edit.root, this.data)
      const prior = this.grants.find((g) => g.root === root && g.deviceId === deviceId)
      if (prior) {
        this.save(this.grants.filter((g) => g !== prior))
      }
      const revision = this.revision
      await this.closing.get(this.key({ deviceId, root }))
      await ProjectSandbox.check(root, mode)
      if (revision !== this.revision || validateRoot(root, this.data).identity !== identity) {
        throw new Error('授权或目录已变化，请刷新重试')
      }
      const parent = parentFor(deviceId)
      if (!parent) {
        throw new Error('请先让成员通过团队链接连接')
      }
      if (this.grants.some((g) => g.root !== root && overlaps(g.root, root))) {
        throw new Error('不能共享嵌套目录')
      }
      code = randomBytes(32).toString('hex')
      const next = this.grants.filter((g) => g.deviceId !== deviceId || g.root !== root)
      this.save([
        ...next,
        { root, identity, parent, deviceId, mode, id: randomUUID(), digest: hash(code) }
      ])
    }
    if (edit.action === 'remove' || edit.action === 'stop') {
      await Promise.all(affected.map((g) => this.closing.get(this.key(g)) ?? Promise.resolve()))
    }
    return {
      grants: this.grants.map(({ id, deviceId, root, mode }) => ({ id, deviceId, root, mode })),
      code
    }
  }

  async request(deviceId: string, parent: string, params: unknown): Promise<ProjectResult> {
    const p = isRecord(params) ? params : {}
    const action =
      typeof p.action === 'string' &&
      ['open', 'browse', 'read', 'search', 'start', 'input', 'close', 'poll'].includes(p.action)
        ? p.action
        : 'share'
    let target: Partial<ProjectGrant> = { deviceId }
    const program = action === 'start' && typeof p.program === 'string' ? p.program : undefined
    try {
      const result = await this.dispatch(deviceId, parent, params, (g) => {
        target = g
      })
      if (action !== 'poll') {
        this.audit(action, target, 'allowed', program)
      }
      return result
    } catch (error) {
      this.audit(action, target, error instanceof ProjectDenied ? 'denied' : 'error', program)
      throw error
    }
  }
  private async dispatch(
    deviceId: string,
    parent: string,
    params: unknown,
    identify: (grant: Grant) => void
  ): Promise<ProjectResult> {
    this.load()
    if (!isRecord(params)) {
      throw new ProjectDenied()
    }
    const p = params
    if (typeof p?.code !== 'string' || p.code.length !== 64) {
      throw new ProjectDenied()
    }
    const digest = hash(p.code)
    const grant = this.grants.find(
      (g) => g.deviceId === deviceId && g.parent === parent && g.digest === digest
    )
    if (!grant) {
      throw new ProjectDenied()
    }
    identify(grant)
    const { root, mode, id } = grant
    const previous = this.running.get(id)
    try {
      if (validateRoot(root, this.data).identity !== grant.identity) {
        throw new ProjectDenied()
      }
      if (p.action === 'open') {
        const generation = this.generation
        if (this.closing.has(this.key(grant))) {
          throw new ProjectDenied()
        }
        await ProjectSandbox.check(root, mode)
        if (
          generation !== this.generation ||
          !this.grants.includes(grant) ||
          this.closing.has(this.key(grant)) ||
          validateRoot(root, this.data).identity !== grant.identity
        ) {
          throw new ProjectDenied()
        }
        let box = this.running.get(id)
        if (!box) {
          box = new ProjectSandbox(
            root,
            mode,
            join(this.data, 'project-sessions', id),
            (program, ok) => this.audit('exit', grant, ok ? 'allowed' : 'error', program)
          )
          this.running.set(id, box)
        }

        if (!this.grants.includes(grant)) {
          throw new ProjectDenied()
        }
        return { name: basename(root), mode, sessions: box.resumable() }
      }
    } catch (error) {
      if (previous && previous === this.running.get(id)) {
        this.running.delete(id)
        this.retire(previous, grant)
      }
      throw error
    }
    if (this.closing.has(this.key(grant))) {
      throw new ProjectDenied()
    }
    if (p.action !== 'browse' && p.action !== 'search' && p.action !== 'read' && mode !== 'full') {
      throw new ProjectDenied()
    }
    const box = this.running.get(id)
    if (!box) {
      throw new ProjectDenied('请先打开项目')
    }
    const result = await box.call(p)
    if (this.running.get(id) !== box) {
      throw new ProjectDenied()
    }
    return result
  }
}
