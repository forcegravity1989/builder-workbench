import { TEAM_DIRECTORY_WRITE_CONFLICT } from '../workbench/team-collaboration/team-directory-merge'
import {
  makeTeamJson,
  mockColdReadCli,
  setupTeamCollaborationTest
} from './team-collaboration.test-fixture'
import { describe, expect, it } from 'vitest'
import { WelinkReportError } from '../workbench/reporting/welink-onebox-client'
import {
  readTeamDirectory,
  writeTeamDirectory
} from '../workbench/team-collaboration/team-directory-client'

describe('team directory write verification', () => {
  const fixture = setupTeamCollaborationTest()

  it('keeps both updates when a host and project are saved from the same old snapshot', async () => {
    const team = { groupId: '1013', spaceId: '2013', route: {}, userDataPath: fixture.userDataDir }
    mockColdReadCli({
      ...team,
      teamJson: makeTeamJson(team.groupId, team.spaceId),
      uploadFileId: '2'
    })
    const { fileId, directory } = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    const base = { ...team, baseFileId: fileId, baseDirectory: directory, memberId: 'u001' }
    const host = { ...directory.hosts[0], host_id: 'alice-host', orca_endpoint: 'alice-endpoint' }
    const project = {
      repo_id: 'checkout',
      source: { member_id: 'u001', local_repo_id: 'checkout' }
    }
    await writeTeamDirectory({ ...base, directory: { ...directory, hosts: [host] } })
    await writeTeamDirectory({
      ...base,
      directory: { ...directory, projects: [...directory.projects, project] }
    })
    const refreshed = await readTeamDirectory({ ...team, refresh: true, skipMembersRefresh: true })
    expect(refreshed.directory.hosts).toContainEqual(host)
    expect(refreshed.directory.projects).toContainEqual(project)
  })

  it('does not upload over a competing remote change to the same host', async () => {
    const team = { groupId: '1014', spaceId: '2014', route: {}, userDataPath: fixture.userDataDir }
    let uploads = 0
    const remote = mockColdReadCli({
      ...team,
      teamJson: makeTeamJson(team.groupId, team.spaceId),
      uploadFileId: '2',
      onUpload: () => {
        uploads++
      }
    })
    const { fileId, directory } = await readTeamDirectory({ ...team, memberSessionId: 'save' })
    const draft = (endpoint: string) => ({
      ...directory,
      hosts: [{ ...directory.hosts[0], orca_endpoint: endpoint }]
    })
    remote.replaceDirectory(JSON.stringify(draft('other-device')))
    await expect(
      writeTeamDirectory({
        ...team,
        baseFileId: fileId,
        baseDirectory: directory,
        memberId: 'u001',
        directory: draft('this-device')
      })
    ).rejects.toThrow(TEAM_DIRECTORY_WRITE_CONFLICT)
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

  it('rereads the directory and recomputes the upload after a 429', async () => {
    const team = { groupId: '1011', spaceId: '2011', route: {}, userDataPath: fixture.userDataDir }
    const teamJson = makeTeamJson(team.groupId, team.spaceId)
    const commands: string[] = []
    const uploads: string[] = []
    const remote = mockColdReadCli({
      ...team,
      teamJson,
      uploadFileId: '2',
      onCommand: (command) => commands.push(command),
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
          throw new WelinkReportError('cli-incompatible', 'Cannot read folder after upload')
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
    ).rejects.toThrow()
    expect(uploadCount).toBe(1)
    failConfirmation = false
    const refreshed = await readTeamDirectory({ ...team, refresh: true, skipMembersRefresh: true })
    expect(refreshed.directory).toEqual(draft)
  })
})
