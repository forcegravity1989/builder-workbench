import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, type Mock, vi } from 'vitest'
import type * as PreflightCommandExec from './preflight/preflight-command-exec'
import type * as WelinkCredentialsReader from '../workbench/team-collaboration/welink-credentials-reader'
import { _resetWelinkCliPacingForTests } from '../workbench/reporting/welink-cli-pacing'
import { _setLocalWelinkCliBinaryCacheForTests } from '../workbench/reporting/welink-cli-executable'
import {
  _resetTeamCacheMemoryForTests,
  flushTeamCacheWritesForTests
} from '../workbench/team-collaboration/team-directory-cache'
import { _resetTeamDirectoryClientForTests } from '../workbench/team-collaboration/team-directory-client'
import { invalidateCurrentMemberCache } from '../workbench/team-collaboration/team-membership-client'

const { execLocalMock, readCredsMock }: { execLocalMock: Mock; readCredsMock: Mock } = vi.hoisted(
  () => ({
    execLocalMock: vi.fn(),
    readCredsMock: vi.fn()
  })
)

vi.mock('./preflight/preflight-command-exec', async (importOriginal) => {
  const actual = await importOriginal<typeof PreflightCommandExec>()
  return { ...actual, execLocalPreflightCommandOrThrow: execLocalMock }
})

vi.mock('../workbench/team-collaboration/welink-credentials-reader', async (importOriginal) => {
  const actual = await importOriginal<typeof WelinkCredentialsReader>()
  return {
    ...actual,
    readLocalWelinkCredentials: (...args: Parameters<typeof actual.readLocalWelinkCredentials>) =>
      readCredsMock.getMockImplementation()
        ? readCredsMock(...args)
        : actual.readLocalWelinkCredentials(...args)
  }
})

export function makeTeamJson(groupId: string, spaceId: string, projectName = 'alpha'): string {
  return `${JSON.stringify(
    {
      schema_version: 1,
      team_group_id: groupId,
      team_space_id: spaceId,
      identity_source: 'welink-cli',
      hosts: [{ member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' }],
      projects: [{ repo_id: 'repo-1', name: projectName }]
    },
    null,
    2
  )}\n`
}

export function md5Of(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

export function mockColdReadCli(args: {
  groupId: string
  spaceId: string
  fileId?: string
  folderId?: string
  memberAccount?: string
  roster?: string[]
  contactNames?: Record<string, string>
  personSearch?: Record<string, string>
  teamJson: string
  onCommand?: (subcmd: string) => void
  onUpload?: (serialized: string) => void
  uploadFileId?: string
  omitListingMd5?: boolean
}) {
  let fileId = args.fileId ?? '2'
  const folderId = args.folderId ?? '1'
  let teamJson = args.teamJson
  execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
    const sub = cliArgs.slice(0, 2).join(' ')
    args.onCommand?.(sub)
    const fileMd5 = md5Of(teamJson)
    if (sub === 'im query-group-member') {
      return {
        stdout: JSON.stringify({
          members: (args.roster ?? [args.memberAccount ?? 'u001']).map((memberAccount) => ({
            memberAccount,
            memberType: 'TYPE_USER'
          }))
        }),
        stderr: ''
      }
    }
    if (sub === 'contact detail') {
      const names = args.contactNames ?? { u001: 'Alice' }
      const users = cliArgs
        .slice(2)
        .flatMap((personAccount) =>
          names[personAccount] ? [{ personAccount, chineseName: names[personAccount] }] : []
        )
      return { stdout: JSON.stringify({ code: users.length ? '0' : '47111', users }), stderr: '' }
    }
    if (sub === 'search person' && args.personSearch) {
      const account = Object.keys(args.personSearch).find((id) => cliArgs.includes(id))
      return {
        stdout: JSON.stringify({
          search_cli_person: {
            code: '200',
            data: account ? [{ w3account: account, chineseName: args.personSearch[account] }] : []
          }
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox folder-list' && cliArgs[cliArgs.indexOf('--folder-id') + 1] === '0') {
      return {
        stdout: JSON.stringify({
          folders: [{ id: Number(folderId), name: 'BW' }],
          files: [],
          totalCount: 1,
          limit: 20,
          offset: 0
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox node-search' || sub === 'onebox folder-list') {
      return {
        stdout: JSON.stringify({
          files: [
            {
              id: Number(fileId),
              name: 'team.json',
              parent: Number(folderId),
              md5: sub === 'onebox folder-list' && args.omitListingMd5 ? undefined : fileMd5,
              path: [{ id: Number(folderId), name: 'BW', parent: 0 }]
            }
          ],
          folders: [],
          limit: sub === 'onebox folder-list' ? 20 : 100,
          offset: 0,
          totalCount: 1
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox file-info') {
      return {
        stdout: JSON.stringify({
          id: Number(fileId),
          name: 'team.json',
          md5: fileMd5,
          parent: Number(folderId),
          modifiedAt: Date.now(),
          versions: 1
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox file-download') {
      const outIdx = cliArgs.indexOf('--output')
      const outDir = cliArgs[outIdx + 1]
      await writeFile(join(outDir, 'team.json'), teamJson, 'utf8')
      return { stdout: 'Download completed!', stderr: '' }
    }
    if (sub === 'onebox file-upload' && args.uploadFileId) {
      const uploadPath = cliArgs.at(-1)
      if (!uploadPath) {
        throw new Error('Missing upload path')
      }
      const serialized = await readFile(uploadPath, 'utf8')
      args.onUpload?.(serialized)
      teamJson = serialized
      fileId = args.uploadFileId
      return { stdout: `Upload completed!\nFile ID: ${fileId}\n`, stderr: '' }
    }
    if (sub === 'onebox file-remove' && args.uploadFileId) {
      return { stdout: 'ok', stderr: '' }
    }
    throw new Error(`Unexpected CLI call: ${cliArgs.join(' ')}`)
  })
  return {
    replaceDirectory: (serialized: string) => {
      teamJson = serialized
    }
  }
}

export { execLocalMock, readCredsMock }

export function setupTeamCollaborationTest() {
  let userDataDir: string

  beforeEach(async () => {
    userDataDir = await mkdtemp(join(tmpdir(), 'bw-team-p0p1-'))
    execLocalMock.mockReset()
    readCredsMock.mockReset()
    readCredsMock.mockResolvedValue({ memberId: 'u001', authenticated: true })
    _setLocalWelinkCliBinaryCacheForTests(null)
    _resetWelinkCliPacingForTests(0)
    _resetTeamDirectoryClientForTests()
    _resetTeamCacheMemoryForTests()
    invalidateCurrentMemberCache()
  })

  afterEach(async () => {
    vi.useRealTimers()
    _resetWelinkCliPacingForTests()
    _setLocalWelinkCliBinaryCacheForTests(undefined)
    await flushTeamCacheWritesForTests(userDataDir)
    await rm(userDataDir, { recursive: true, force: true })
  })

  return {
    get userDataDir() {
      return userDataDir
    }
  }
}
