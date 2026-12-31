import { describe, expect, it } from 'vitest'
import {
  AUDITED_TEAM_READ_METHODS,
  TEAM_READ_DENIED_METHODS,
  isExpectedTeamReadError,
  isQuietTeamReadDenial,
  isRoutineReadRuntimeMethod,
  isRoutineReadRuntimeRequest,
  teamReadDenialReason,
  teamReadParamsDenialReason,
  teamReadRequestParams,
  teamReadTerminalStreamHandler
} from './runtime-rpc-team-read-policy'
import { ALL_RPC_METHODS } from '../methods/rpc-method-registry'
import { REMOTE_BROWSER_VIEWPORT_PROBE_EXPRESSION } from '../../../../shared/remote-browser-viewport-probe'
import { TerminalStreamOpcode } from '../../../../shared/terminal/stream/terminal-stream-protocol'

describe('team-read RPC policy', () => {
  it('treats only the fixed terminal existence checks as expected errors', () => {
    expect(isExpectedTeamReadError('terminal.resolvePane', 'terminal_not_found')).toBe(true)
    expect(isExpectedTeamReadError('terminal.list', 'terminal_liveness_unavailable')).toBe(true)
    expect(isExpectedTeamReadError('terminal.resolvePane', 'something_else')).toBe(false)
    expect(isExpectedTeamReadError('terminal.create', 'terminal_not_found')).toBe(false)
    expect(isExpectedTeamReadError('terminal.list', undefined)).toBe(false)
  })

  it('only lists methods that exist, so a rename cannot silently turn a rule off', () => {
    const known = new Set<string>(ALL_RPC_METHODS.map((method) => method.name))
    expect([...TEAM_READ_DENIED_METHODS].filter((m) => !known.has(m))).toEqual([])
    expect([...AUDITED_TEAM_READ_METHODS].filter((m) => !known.has(m))).toEqual([])
  })

  it('denies each blocked action at its core entry', () => {
    for (const method of [
      // Sending input or messages to a terminal, an agent or a model
      'terminal.send',
      'agentSession.send',
      'agentSession.queuedMessagesSendAll',
      'agentSession.resumeUsageLimitContinue',
      'agentSession.mcpAppCallTool',
      'agentSession.mcpAppSetModelContext',
      'agentSession.setTargetSelection',
      'orchestration.send',
      'orchestration.workerTerminalUserInput',
      'pairing.delegatedMobileDevice.sync',
      'bots.sendRunAgain',
      'bots.items.owner.comment',
      'bots.items.owner.status',
      'bots.chats',
      'bots.items.owner.list',
      'bots.groups.read',
      'bots.update',
      'bots.delete',
      'bots.chat.reset',
      'git.generateCommitMessage',
      // Reading files outside the shared project
      'files.browseServerDir',
      'browser.upload',
      'skills.previewInstall',
      'accounts.antigravityRename',
      'accounts.antigravityReorder',
      'accounts.deepseekClearApiKey',
      'accounts.deepseekSaveApiKey',
      'accounts.removeData',
      'accounts.selectData',
      'accounts.useClaudeResetGrant',
      'agentCliUpdate.autoRun',
      'agentCliUpdate.consentSet',
      'pairedServerAsks.setServerAccess',
      'pairedServerAsks.decide',
      'agentSession.signInEnv',
      'browser.profileCookieRefreshSource',
      'browser.profileImportSitesFromBrowser',
      'browser.profileListSourceSites',
      'browser.profileRefreshCookies',
      'project.checkSecretsReadiness',
      'project.deleteSecretBinding',
      'project.listSecretBindings',
      'project.readInlineIcons',
      'project.setSecretBinding',
      // Writing back under the host owner's accounts
      'github.mergePR',
      'gitlab.updateMR',
      'jira.addIssueComment',
      // Changing project files, Git and worktrees
      'files.write',
      'git.commit',
      'git.taskFolderCommitMember',
      'git.taskFolderPushMember',
      'repo.cloneCancellable',
      'workspaceCleanup.applyRules',
      'workspaceCleanup.deleteOldOrcaChats',
      'workspaceCleanup.oldOrcaChats',
      'workspaceCleanup.runNow',
      'worktree.create',
      'repo.add',
      // Driving the host's desktop and devices
      'computer.click',
      'emulator.exec'
    ]) {
      expect(teamReadDenialReason('team-read', method)).toContain('授予完全访问')
      expect(teamReadDenialReason('full', method)).toBeNull()
      expect(teamReadDenialReason(undefined, method)).toBeNull()
    }
  })

  it('allows everything else a member can click, including sessions, terminals and settings', () => {
    for (const method of [
      'accounts.deepseekCredentialsStatus',
      'accounts.listData',
      'agentCliUpdate.consentGet',
      'pairedServerAsks.servers',
      'repo.list',
      'worktree.list',
      'git.taskFolderStatus',
      'git.taskFolderMemberDiff',
      'bots.list',
      'bots.roster',
      'bots.avatar.read',
      'files.read',
      'terminal.read',
      'terminal.multiplex',
      'terminal.updateViewport',
      'terminal.close',
      'session.tabs.activate',
      'session.tabs.close',
      'agentSession.history',
      'workbench.materials.save',
      'workbench.milestones.save',
      'settings.update',
      'browser.eval',
      'browser.exec',
      'browser.goto'
    ]) {
      expect(teamReadDenialReason('team-read', method)).toBeNull()
    }
    expect(teamReadDenialReason('full', 'terminal.send')).toBeNull()
    expect(teamReadDenialReason(undefined, 'terminal.send')).toBeNull()
  })

  it('keeps a member from moving the owner window and from opening local files', () => {
    expect(teamReadRequestParams('team-read', 'worktree.activate', { worktree: 'id:1' })).toEqual({
      worktree: 'id:1',
      notifyClients: false,
      navigation: 'caller'
    })
    expect(teamReadRequestParams('team-read', 'session.tabs.activate', { tabId: 't1' })).toEqual({
      tabId: 't1',
      notifyClients: false,
      navigation: 'caller'
    })
    expect(teamReadRequestParams('full', 'worktree.activate', { worktree: 'id:1' })).toEqual({
      worktree: 'id:1'
    })
    for (const url of [
      'file:///C:/Users/x/.ssh/id_rsa',
      'C:\\Users\\x\\secret.txt',
      '/etc/passwd'
    ]) {
      expect(teamReadParamsDenialReason('team-read', 'browser.goto', { url })).toContain('本地文件')
    }
    expect(
      teamReadParamsDenialReason('team-read', 'browser.goto', { url: 'localhost:3000' })
    ).toBeNull()
    expect(
      teamReadParamsDenialReason('full', 'browser.goto', { url: 'file:///etc/passwd' })
    ).toBeNull()
  })

  it('allows reading a project review direction but requires full access to persist or reset it', () => {
    const method = 'workbench.projectReviewDirection'
    const read = { repoId: 'project', hostId: 'local' }
    expect(teamReadParamsDenialReason('team-read', method, read)).toBeNull()
    for (const selection of [null, { target: 'upstream', publish: 'origin' }]) {
      const params = { ...read, selection }
      expect(teamReadParamsDenialReason('team-read', method, params)).not.toBeNull()
      expect(teamReadParamsDenialReason('full', method, params)).toBeNull()
    }
  })

  it('blocks host execution and machine-wide history independently of the payload', () => {
    for (const method of [
      'terminal.create',
      'terminal.split',
      'terminal.createAgentSession',
      'terminal.ensureAgentSession',
      'session.tabs.createTerminal',
      'agentSession.create',
      'terminal.recoverPane',
      'worktree.archive',
      'worktree.restore',
      'layout.reopenHeldPanes',
      'layout.startWslHeldPanes',
      'agentSession.queuedMessageUpdate',
      'agentSession.queuedMessageEditHold',
      'agentSession.queuedMessageDelete',
      'agentSession.queuedMessageMove',
      'agentSession.ensure',
      'agent.launch',
      'agent.send',
      'orchestration.taskCreate',
      'orchestration.workerStart',
      'automation.create',
      'automation.runNow',
      'automation.update',
      'skills.install',
      'accounts.hostSignInStart',
      'aiVault.listSessions',
      'aiVault.searchSessions',
      'files.saveBegin',
      'files.saveChunk',
      'files.saveCommit',
      'files.saveAbort',
      'files.uploadBegin',
      'files.uploadCommit',
      'files.replaceWithUpload',
      'repo.checkCloneTarget',
      'repo.defaultCreateParent',
      'repo.cloneCancel',
      'repo.addRemote',
      'files.writeIfUnchanged'
    ]) {
      expect(teamReadDenialReason('team-read', method), method).not.toBeNull()
      expect(teamReadDenialReason('full', method)).toBeNull()
      expect(teamReadDenialReason(undefined, method)).toBeNull()
    }
    for (const method of [
      'automation.list',
      'automation.runs',
      'files.search',
      'files.searchPaths',
      'agentSession.history'
    ]) {
      expect(teamReadDenialReason('team-read', method)).toBeNull()
    }
  })

  it('keeps terminal output and window size flowing but drops a member keystrokes', () => {
    const frames: number[] = []
    const handler = (frame: { opcode: number }): void => {
      frames.push(frame.opcode)
    }
    let mode: 'team-read' | 'full' = 'team-read'
    const streamHandler = teamReadTerminalStreamHandler(() => mode, handler as never)
    const send = (): void => {
      for (const opcode of [
        TerminalStreamOpcode.Input,
        TerminalStreamOpcode.Resize,
        TerminalStreamOpcode.ClaimViewport,
        TerminalStreamOpcode.Ack
      ]) {
        streamHandler({ opcode, payload: new Uint8Array() } as never)
      }
    }
    send()
    expect(frames).toEqual([
      TerminalStreamOpcode.Resize,
      TerminalStreamOpcode.ClaimViewport,
      TerminalStreamOpcode.Ack
    ])

    // The host switches the member to full access while the terminal is open, then back.
    frames.length = 0
    mode = 'full'
    send()
    expect(frames).toEqual([
      TerminalStreamOpcode.Input,
      TerminalStreamOpcode.Resize,
      TerminalStreamOpcode.ClaimViewport,
      TerminalStreamOpcode.Ack
    ])
    frames.length = 0
    mode = 'team-read'
    send()
    expect(frames).toEqual([
      TerminalStreamOpcode.Resize,
      TerminalStreamOpcode.ClaimViewport,
      TerminalStreamOpcode.Ack
    ])
  })

  it('logs actions that run or change things on the host, and hides routine reads', () => {
    expect(isQuietTeamReadDenial('browser.clientHost.attach')).toBe(true)
    expect(isQuietTeamReadDenial('worktree.create')).toBe(false)
    for (const method of [
      'project.list',
      'terminal.read',
      'terminal.multiplex',
      'browser.mouseMove',
      'browser.screencast',
      'workbench.metrics.refresh'
    ]) {
      expect(isRoutineReadRuntimeMethod(method)).toBe(true)
    }
    for (const method of [
      'terminal.send',
      'browser.eval',
      'settings.update',
      'session.tabs.close',
      'workbench.review.receive',
      'workbench.prototypeReview.annotations.add',
      'terminal.stop',
      'agentSession.cancel',
      'skills.install',
      'automation.runNow'
    ]) {
      expect(isRoutineReadRuntimeMethod(method)).toBe(false)
    }
    // The viewer's fixed size probe is a read; any other page script is still logged.
    expect(
      isRoutineReadRuntimeRequest('browser.eval', {
        expression: REMOTE_BROWSER_VIEWPORT_PROBE_EXPRESSION
      })
    ).toBe(true)
    expect(isRoutineReadRuntimeRequest('browser.eval', { expression: 'document.title' })).toBe(
      false
    )
    expect(isRoutineReadRuntimeRequest('project.list', undefined)).toBe(true)
  })
})
