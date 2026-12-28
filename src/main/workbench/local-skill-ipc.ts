import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { mainWindowWebContents } from '../window/app-window-registry'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  configureSkillCatalog,
  networkLocalSkills,
  listLocalSkills,
  importLocalSkill
} from './local-skills'

function authorize(event: IpcMainInvokeEvent): void {
  if (event.sender !== mainWindowWebContents() || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('仅限本机 Monica 主窗口')
  }
}
export function registerLocalSkillHandlers(store: Store, runtime: OrcaRuntimeService): void {
  configureSkillCatalog(async () => ({
    repos: store.getRepos(),
    providerRootOverrides: await runtime.resolveSkillDiscoveryProviderRoots({ kind: 'native-host' })
  }))
  ipcMain.handle('workbench:local-skills:list', (event, scope: unknown) => {
    authorize(event)
    return scope === 'network' ? networkLocalSkills() : listLocalSkills()
  })
  ipcMain.handle('workbench:local-skills:import', (event, id: unknown, target: unknown) => {
    authorize(event)
    if (typeof id !== 'string' || (target !== 'claude' && target !== 'codex')) {
      throw new Error('无效的技能或目标')
    }
    return importLocalSkill(id, target)
  })
}
