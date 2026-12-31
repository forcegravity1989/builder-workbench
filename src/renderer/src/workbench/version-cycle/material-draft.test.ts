import { describe, expect, it } from 'vitest'
import { MaterialDraftController } from './material-draft'
import { mergeMaterial } from './material-merge'
import type { PlanMeetingMinutes } from '../../../../shared/workbench/version-material'

const base = { schema_version: 3 as const, version: 'v1', cycleId: 'one', title: 'initial' }
describe('material draft concurrency', () => {
  // 环 4 ratchet 对冲：相邻两条空文档边界用例合并为一条，断言原样保留。
  it('keeps an unsaved new document editable while no file exists and reports deletion of an existing document', async () => {
    let remote: { document: typeof base; revision: string } | null = null
    const controller = new MaterialDraftController<typeof base>(
      {
        read: async () => remote,
        save: async (input) => ({ document: input.document, revision: 'saved' })
      },
      () => {}
    )
    controller.restore({ document: base, expectedRevision: null, dirty: true })
    await controller.refresh()
    expect(controller.value?.remote).toBeUndefined()
    expect(controller.value?.error).toBeUndefined()
    remote = { document: { ...base, title: 'another writer' }, revision: 'other' }
    await controller.refresh()
    expect(controller.value?.remote?.document.title).toBe('another writer')
    remote = null
    await controller.refresh()
    expect(controller.value).toMatchObject({ document: base, expectedRevision: null, dirty: true })
    expect(controller.value?.remote).toBeUndefined()
    expect(controller.value?.error).toBeUndefined()

    const deleted = new MaterialDraftController<typeof base>(
      {
        read: async () => null,
        save: async (input) => ({ document: input.document, revision: 'saved' })
      },
      () => {}
    )
    deleted.restore({ document: base, expectedRevision: 'existing', dirty: true })
    await deleted.refresh()
    expect(deleted.value?.remote).toBeNull()
    expect(deleted.value?.expectedRevision).toBe('existing')
    expect(deleted.value?.error).toBeTruthy()
  })
  it('invalidates reads even when a cached object is restored again', async () => {
    let finish!: (value: { document: typeof base; revision: string }) => void
    const controller = new MaterialDraftController<typeof base>(
      {
        read: () =>
          new Promise((resolve) => {
            finish = resolve
          }),
        save: async (input) => ({ document: input.document, revision: 'saved' })
      },
      () => {}
    )
    const cached = { document: base, expectedRevision: 'old', dirty: false }
    controller.restore(cached)
    const refresh = controller.refresh()
    controller.restore({ ...cached, document: { ...base, cycleId: 'two' } })
    controller.restore(cached)
    finish({ document: { ...base, cycleId: 'two' }, revision: 'wrong-cycle' })
    await refresh
    expect(controller.value).toBe(cached)
    // A later poll reading back the same revision as a new object must keep
    // the cached identity — identity churn would close preview dialogs and
    // re-run evidence freshness on every poll.
    const unchanged = controller.refresh()
    finish({ document: { ...cached.document }, revision: 'old' })
    await unchanged
    expect(controller.value).toBe(cached)
    // A real revision change still republishes the remote document.
    const changed = controller.refresh()
    const next = { ...cached.document, title: 'from model' }
    finish({ document: next, revision: 'new' })
    await changed
    expect(controller.value).toMatchObject({ document: next, expectedRevision: 'new' })
  })
  it('holds the save lock during conflict readback and retains both versions without retrying', async () => {
    let finish!: (value: { document: typeof base; revision: string }) => void
    let saves = 0
    const controller = new MaterialDraftController<typeof base>(
      {
        read: () =>
          new Promise((resolve) => {
            finish = resolve
          }),
        save: async () => {
          saves++
          throw Object.assign(new Error('conflict'), { code: 'revision-conflict' })
        }
      },
      () => {}
    )
    controller.restore({ document: base, expectedRevision: 'old', dirty: true })
    const first = controller.save()
    await Promise.resolve()
    expect(await controller.save()).toBe(false)
    const remote = { document: { ...base, title: 'from model' }, revision: 'remote' }
    finish(remote)
    expect(await first).toBe(false)
    expect(controller.value).toMatchObject({ document: base, expectedRevision: 'old', remote })
    expect(await controller.save()).toBe(false)
    expect(saves).toBe(1)
  })
  it('stale async reads restore neither a cleared selection nor a newer saved edit', async () => {
    let finish!: (value: { document: typeof base; revision: string }) => void
    const cleared = new MaterialDraftController<typeof base>(
      {
        read: () =>
          new Promise((resolve) => {
            finish = resolve
          }),
        save: async (input) => ({ document: input.document, revision: 'saved' })
      },
      () => {}
    )
    cleared.restore({ document: base, expectedRevision: 'old', dirty: false })
    const clearedRefresh = cleared.refresh()
    cleared.clear()
    finish({ document: base, revision: 'old' })
    await clearedRefresh
    expect(cleared.value).toBeNull()

    let finishRead!: (value: { document: typeof base; revision: string }) => void
    const edited = new MaterialDraftController<typeof base>(
      {
        read: () =>
          new Promise((resolve) => {
            finishRead = resolve
          }),
        save: async (input) => ({ document: input.document, revision: 'saved' })
      },
      () => {}
    )
    edited.restore({ document: base, expectedRevision: 'old', dirty: false })
    const editedRefresh = edited.refresh()
    edited.edit({ ...base, title: 'new text' })
    await edited.save()
    finishRead({ document: base, revision: 'old' })
    await editedRefresh
    expect(edited.value).toMatchObject({
      document: { title: 'new text' },
      expectedRevision: 'saved',
      dirty: false
    })
  })
  it('does not apply save completion to a reselected version', async () => {
    let finish!: (value: { document: typeof base; revision: string }) => void
    const controller = new MaterialDraftController<typeof base>(
      {
        read: async () => null,
        save: () =>
          new Promise((resolve) => {
            finish = resolve
          })
      },
      () => {}
    )
    controller.restore({ document: base, expectedRevision: 'old', dirty: true })
    const save = controller.save()
    controller.restore({
      document: { ...base, version: 'v2' },
      expectedRevision: 'two',
      dirty: false
    })
    controller.restore({
      document: { ...base, title: 'reselected' },
      expectedRevision: 'new',
      dirty: true
    })
    finish({ document: base, revision: 'saved' })
    await save
    expect(controller.value).toMatchObject({
      document: { title: 'reselected' },
      expectedRevision: 'new',
      dirty: true
    })
  })
  it('keeps edits made during save dirty against the returned revision', async () => {
    let finish!: (value: { document: typeof base; revision: string }) => void
    const controller = new MaterialDraftController<typeof base>(
      {
        read: async () => null,
        save: () =>
          new Promise((resolve) => {
            finish = resolve
          })
      },
      () => {}
    )
    controller.restore({ document: base, expectedRevision: 'old', dirty: true })
    const save = controller.save()
    controller.edit({ ...base, title: 'newer typing' })
    finish({ document: base, revision: 'saved' })
    await save
    expect(controller.value).toMatchObject({
      document: { title: 'newer typing' },
      expectedRevision: 'saved',
      dirty: true
    })
  })
  it('keeps confirmation bound to the reviewed minutes in either save order, including after recovery', async () => {
    const minutes: PlanMeetingMinutes = {
      consensus: ['A'],
      followups: [{ id: '1', text: 'review A', closed: false }],
      confirmed: false
    }
    const confirmed = { ...minutes, confirmed: true, confirmedAt: '2026-12-31T01:00:00Z' }
    const edited = {
      ...minutes,
      consensus: ['B'],
      followups: [{ id: '1', text: 'review B', closed: false }],
      updatedAt: '2026-12-31T01:01:00Z'
    }
    const original = { ...base, minutes }
    for (const [local, saved] of [
      [confirmed, edited],
      [edited, confirmed]
    ]) {
      const remote = {
        document: { ...base, minutes: saved, title: 'independent' },
        revision: 'new'
      }
      const open = () =>
        new MaterialDraftController<typeof original>(
          {
            read: async () => remote,
            save: async ({ document, expectedRevision }) => {
              if (expectedRevision !== remote.revision) {
                throw Object.assign(new Error('conflict'), { code: 'revision-conflict' })
              }
              return { document, revision: 'resolved' }
            }
          },
          () => {},
          mergeMaterial
        )
      const draft = open()
      draft.useRemote({ document: original, revision: 'old' })
      draft.edit({ ...original, minutes: local })
      expect(await draft.save()).toBe(false)
      expect(draft.value?.remote).toEqual(remote)
      const recovered = open()
      recovered.restore(structuredClone(draft.value!))
      await recovered.refresh()
      expect(await recovered.save()).toBe(false)
      expect(recovered.value?.document.minutes).toEqual(local)
      expect(recovered.value?.remote).toEqual(remote)
      recovered.useMerged(recovered.value!.document, remote.revision)
      expect(await recovered.save()).toBe(true)
      expect(recovered.value?.document).toEqual({ ...remote.document, minutes: local })
      draft.useRemote(remote)
      expect(draft.value?.document.minutes).toEqual(saved)
      expect(
        mergeMaterial(original, { ...original, minutes: local }, { ...original, title: 'other' })
      ).toEqual({ ...original, minutes: local, title: 'other' })
    }
  })
})
