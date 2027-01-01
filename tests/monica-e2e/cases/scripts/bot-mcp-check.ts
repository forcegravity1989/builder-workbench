import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setAppEnvironment } from '../../../../src/shared/app-lifecycle/app-environment'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { useBotToolCredentialsRoot as setTestCredentialsRoot } from '../../../../src/main/bots/bot-tool-credentials'
import { changeBotToolEntries } from '../../../../src/main/bots/bot-tools-file'
import {
  removeMcpServer,
  readHostEntries,
  setMcpServerAgentEnabled
} from '../../../../src/main/mcp-servers/mcp-host-list'
import { sessionMcpLaunchTools } from '../../../../src/main/mcp-servers/session-mcp-launch'
import { mcpServerConnection } from '../../../../src/main/mcp-servers/mcp-server-connection'
import { initOrcaProfilePaths } from '../../../../src/main/orca-profiles/profile-storage-paths'

async function check() {
  const root = process.argv[2]
  assert(root && root === process.env.USERPROFILE && root === process.env.HOME)
  setAppEnvironment({
    getPath: () => root,
    getAppPath: () => root,
    getVersion: () => '0.0.0',
    isPackaged: () => true,
    getCliLauncherPath: () => null,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initOrcaProfilePaths()
  setTestCredentialsRoot(join(root, 'credentials'))
  const hostFolder = join(root, 'host')
  const bots = ['a', 'b'].map((id) =>
    makeTestBot({
      id,
      name: id,
      folder: id,
      folderWorkspaceId: id,
      hostMcpServers: false
    })
  )
  const runtime = {
    bots: { enabled: () => true, list: () => bots },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
  }
  const relay = {
    grant: async () => ({ origin: 'http://127.0.0.1:4100', token: 'fixture' }),
    botOf: (token: string) => bots.find((bot) => token === bot.id)?.id ?? null
  }
  const names = async (bot: (typeof bots)[number] | null) => {
    const directory = join(root, bot?.folder ?? 'ordinary')
    await mkdir(directory, { recursive: true })
    const workspaceId = bot ? `folder:${bot.folderWorkspaceId}` : 'repo::/chat'
    const launch = await sessionMcpLaunchTools(
      bot,
      { provider: 'claude', location: { workspaceId } },
      directory,
      { relay, hostFolder }
    )
    assert(launch.launched, '工具配置读取失败')
    return launch.tools.servers.map((server) => server.name)
  }
  const sharedId = 'id-global'
  const scoped = 'id-limited'
  const connect = (id: string, botToken?: string) =>
    mcpServerConnection(
      runtime,
      {
        id,
        agent: 'claude',
        workspaceId: id === scoped ? 'folder:restricted' : 'repo::/chat',
        botToken
      },
      { relay, folder: hostFolder }
    )

  const command = process.execPath
  await changeBotToolEntries(hostFolder, () => [
    { server: { name: 'shared', command, args: ['--version'] }, extras: { id: sharedId } },
    {
      server: { name: 'restricted', command, args: ['--version'] },
      extras: { id: scoped, workspaces: { later: false, on: ['folder:restricted'], off: [] } }
    }
  ])
  const [a, b] = bots
  assert.deepEqual(await names(null), ['shared'])
  assert.deepEqual(await names(a), [])
  assert.deepEqual(await names(b), [])
  a.hostMcpServers = true
  const enabled = await names(a)
  assert.deepEqual(enabled, ['shared'])
  assert.deepEqual(await names(b), [])
  assert.deepEqual(await connect(sharedId, a.id), {
    on: true,
    command,
    args: ['--version'],
    env: {}
  })
  assert.deepEqual(await connect(scoped, a.id), { on: false })
  assert.equal((await connect(scoped)).on, true)
  await assert.rejects(connect(sharedId, b.id), { code: 'mcp_server_not_for_caller' })
  await setMcpServerAgentEnabled(sharedId, 'claude', false, hostFolder)
  const disabled = await names(null)
  assert.deepEqual(disabled, [])
  assert.deepEqual(await connect(sharedId), { on: false })
  assert.deepEqual(await names(a), [])
  await setMcpServerAgentEnabled(sharedId, 'claude', true, hostFolder)
  assert.deepEqual(await names(null), ['shared'])
  await removeMcpServer(sharedId, hostFolder)
  await removeMcpServer(scoped, hostFolder)
  assert.deepEqual((await readHostEntries(hostFolder)).entries, [])
  const empty = await names(null)
  assert.deepEqual(empty, [])
  assert.deepEqual(await connect(sharedId), { on: false })
  return { enabled, disabled, empty }
}

void check().then((result) => process.stdout.write(JSON.stringify(result)))
