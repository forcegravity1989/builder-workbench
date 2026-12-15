import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { getTrustedUIRendererWebContents } from '../ipc/ui'
import { listLocalSkills, importLocalSkill } from './local-skills'

function authorize(event: IpcMainInvokeEvent): void {
  if (
    event.sender !== getTrustedUIRendererWebContents() ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error('仅限本机 Monica 主窗口')
  }
}
export function registerLocalSkillHandlers(): void {
  ipcMain.handle('workbench:local-skills:list', (event) => {
    authorize(event)
    return listLocalSkills()
  })
  ipcMain.handle('workbench:local-skills:import', (event, id: unknown, target: unknown) => {
    authorize(event)
    if (typeof id !== 'string' || (target !== 'claude' && target !== 'codex')) {
      throw new Error('无效的技能或目标')
    }
    return importLocalSkill(id, target)
  })
}
