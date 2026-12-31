import { TEAM_DIRECTORY_WRITE_CONFLICT } from '../workbench/team-collaboration/team-directory-merge'
import {
  makeTeamJson,
  mockColdReadCli,
  setupTeamCollaborationTest
} from './team-collaboration.test-fixture'
import { describe, expect, it, vi } from 'vitest'
import { projectPrefix } from '../../shared/workbench/team-project'
import { WelinkReportError } from '../workbench/reporting/welink-onebox-client'
import {
  readTeamDirectory,
  writeTeamDirectory
} from '../workbench/team-collaboration/team-directory-client'

describe('team directory write verification', () => {
  const fixture = setupTeamCollaborationTest()

  it('keeps independent changes but rejects a batch whose existing registration was revoked', async () => {
    const team = { groupId: '1013', spaceId: '2013', route: {}, userDataPath: fixture.userDataDir }
    let uploads = 0
    const commands: string[] = []
    const remote = mockColdReadCli({
      ...team,
      onCommand: (command) => commands.push(command),
      teamJson: makeTeamJson(team.groupId, team.spaceId),
      uploadFileId: '2',
      onUpload: () => {
        uploads++
      }
    })
    const { fileId, directory } = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    const base = { ...team, baseFileId: fileId, baseDirectory: directory, memberId: 'u001' }
    const host = { ...directory.hosts[0], host_id: 'alice-host', orca_endpoint: 'alice-endpoint' }
    const project = {
      repo_id: `${projectPrefix}00000000-0000-4000-8000-000000000001`,
      source: { member_id: 'u001', local_repo_id: 'checkout' }
    }
    commands.length = 0
    await writeTeamDirectory({ ...base, directory: { ...directory, hosts: [host] } })
    expect(commands).toHaveLength(5)
    commands.length = 0
    await writeTeamDirectory({
      ...base,
      directory: { ...directory, projects: [...directory.projects, project] }
    })
    const refreshed = await readTeamDirectory({ ...team, refresh: true, skipMembersRefresh: true })
    expect(commands).toHaveLength(6)
    expect(commands.at(-1)).toBe('onebox file-info')
    expect(refreshed.directory.hosts).toContainEqual(host)
    expect(refreshed.directory.projects).toContainEqual(project)

    const secondProject = {
      repo_id: `${projectPrefix}00000000-0000-4000-8000-000000000002`,
      source: { member_id: 'u001', local_repo_id: 'second-checkout' }
    }
    const remaining = refreshed.directory.projects.filter((row) => row.repo_id !== project.repo_id)
    remote.replaceDirectory(JSON.stringify({ ...refreshed.directory, projects: remaining }))
    await expect(
      writeTeamDirectory({
        ...base,
        baseDirectory: refreshed.directory,
        baseFileId: refreshed.fileId,
        directory: {
          ...refreshed.directory,
          projects: [...refreshed.directory.projects, secondProject]
        },
        requiredProjects: [project]
      })
    ).rejects.toThrow(TEAM_DIRECTORY_WRITE_CONFLICT)
    expect(uploads).toBe(2)
    const afterConflict = await readTeamDirectory({ ...team, refresh: true })
    expect(afterConflict.directory.projects).toEqual(remaining)
  })

  it('does not upload over a competing remote change to the same host', async () => {
    const team = { groupId: '1014', spaceId: '2014', route: {}, userDataPath: fixture.userDataDir }
    let uploads = 0
    let listings = 0
    let downloads = 0
    let competingChange: string | undefined
    const remote = mockColdReadCli({
      ...team,
      teamJson: makeTeamJson(team.groupId, team.spaceId),
      uploadFileId: '2',
      onCommand: (command) => {
        if (command === 'onebox file-download') {
          downloads++
        }
        if (command === 'onebox folder-list' && ++listings === 2 && competingChange) {
          remote.replaceDirectory(competingChange)
        }
      },
      onUpload: () => {
        uploads++
      }
    })
    const { fileId, directory } = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    const draft = (endpoint: string) => ({
      ...directory,
      hosts: [{ ...directory.hosts[0], orca_endpoint: endpoint }]
    })
    const save = () =>
      writeTeamDirectory({
        ...team,
        baseFileId: fileId,
        baseDirectory: directory,
        memberId: 'u001',
        directory: draft('this-device')
      })
    // First race the final pre-upload check, then retry against the already changed file.
    listings = 0
    downloads = 0
    competingChange = JSON.stringify(draft('other-device'))
    await expect(save()).rejects.toThrow(TEAM_DIRECTORY_WRITE_CONFLICT)
    expect(listings).toBe(2)
    expect(downloads).toBe(1)
    await expect(save()).rejects.toThrow(TEAM_DIRECTORY_WRITE_CONFLICT)
    expect(downloads).toBe(2)
    expect(uploads).toBe(0)
  })

  it('preserves independent remote edits and serializes simultaneous saves from the same draft', async () => {
    const team = { groupId: '1010', spaceId: '2010', route: {}, userDataPath: fixture.userDataDir }
    const teamJson = makeTeamJson(team.groupId, team.spaceId)
    const remote = mockColdReadCli({ ...team, teamJson, uploadFileId: '2' })
    const opened = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    const remoteProject = {
      repo_id: 'remote-project',
      source: { member_id: 'u002', local_repo_id: 'remote-project' }
    }
    remote.replaceDirectory(
      JSON.stringify({
        ...opened.directory,
        projects: [...opened.directory.projects, remoteProject]
      })
    )
    const save = (repoId: string) =>
      writeTeamDirectory({
        ...team,
        baseFileId: opened.fileId,
        baseDirectory: opened.directory,
        memberId: 'u001',
        directory: {
          ...opened.directory,
          projects: [
            ...opened.directory.projects,
            { repo_id: repoId, source: { member_id: 'u001', local_repo_id: repoId } }
          ]
        }
      })
    const [first, second] = await Promise.all([save('local-first'), save('local-second')])
    expect(first.directory.projects.map(({ repo_id }) => repo_id)).toEqual(
      expect.arrayContaining(['repo-1', 'remote-project', 'local-first'])
    )
    const projects = second.directory.projects.map(({ repo_id }) => repo_id)
    expect(projects).toHaveLength(4)
    expect(projects).toEqual(
      expect.arrayContaining(['repo-1', 'remote-project', 'local-first', 'local-second'])
    )
    const refreshed = await readTeamDirectory({ ...team, refresh: true, skipMembersRefresh: true })
    expect(refreshed.directory).toEqual(second.directory)
  })

  it('rereads and recomputes after a 429 even when preparation takes longer than the retry window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const team = { groupId: '1011', spaceId: '2011', route: {}, userDataPath: fixture.userDataDir }
    const teamJson = makeTeamJson(team.groupId, team.spaceId)
    const commands: string[] = []
    const uploads: string[] = []
    const remote = mockColdReadCli({
      ...team,
      teamJson,
      uploadFileId: '2',
      onCommand: (command) => {
        commands.push(command)
        if (command === 'onebox folder-list' && commands.length === 1) {
          vi.setSystemTime(Date.now() + 21_000)
        }
      },
      onUpload: (serialized) => {
        uploads.push(serialized)
        if (uploads.length === 1) {
          const directory = JSON.parse(teamJson)
          directory.projects.push({ repo_id: 'remote-during-cooldown' })
          remote.replaceDirectory(JSON.stringify(directory))
          throw new WelinkReportError('rate-limit', 'Error: status 429 Frequency Control')
        }
      }
    })
    const opened = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    commands.length = 0
    const saved = await writeTeamDirectory({
      ...team,
      baseFileId: opened.fileId,
      baseDirectory: opened.directory,
      memberId: 'u001',
      directory: {
        ...opened.directory,
        projects: [
          ...opened.directory.projects,
          { repo_id: 'local-draft', source: { member_id: 'u001', local_repo_id: 'local-draft' } }
        ]
      }
    })
    expect(uploads).toHaveLength(2)
    expect(uploads[0]).not.toContain('remote-during-cooldown')
    expect(uploads[1]).toContain('remote-during-cooldown')
    expect(
      commands.slice(
        commands.indexOf('onebox file-upload') + 1,
        commands.lastIndexOf('onebox file-upload')
      )
    ).toContain('onebox file-download')
    expect(saved.directory.projects.map(({ repo_id }) => repo_id)).toEqual(
      expect.arrayContaining(['repo-1', 'local-draft', 'remote-during-cooldown'])
    )
  })

  it('rejects an unconfirmed upload and can read the remote result on refresh', async () => {
    const team = { groupId: '1012', spaceId: '2012', route: {}, userDataPath: fixture.userDataDir }
    const teamJson = makeTeamJson(team.groupId, team.spaceId)
    let failConfirmation = false
    let uploadCount = 0
    mockColdReadCli({
      ...team,
      teamJson,
      uploadFileId: '2',
      onUpload: () => {
        uploadCount += 1
        failConfirmation = true
      },
      onCommand: (command) => {
        if (failConfirmation && command === 'onebox folder-list') {
          throw new WelinkReportError('rate-limit', '429 after upload')
        }
      }
    })
    const opened = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    const draft = {
      ...opened.directory,
      projects: [
        ...opened.directory.projects,
        { repo_id: 'local-draft', source: { member_id: 'u001', local_repo_id: 'local-draft' } }
      ]
    }
    await expect(
      writeTeamDirectory({
        ...team,
        baseFileId: opened.fileId,
        baseDirectory: opened.directory,
        memberId: 'u001',
        directory: draft
      })
    ).rejects.toThrow('未能确认团队目录是否已保存。WeLink 请求过于频繁，请稍后核对。')
    expect(uploadCount).toBe(1)
    failConfirmation = false
    const refreshed = await readTeamDirectory({ ...team, refresh: true, skipMembersRefresh: true })
    expect(refreshed.directory).toEqual(draft)
  })
})
