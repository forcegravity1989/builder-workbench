import { projectSettingsTest } from '../../app-fixtures/workbench-project-settings'
import { verifyMilestones } from '../../app-fixtures/workbench-milestones'
import { verifyMilestoneRestart } from '../../app-fixtures/workbench-milestone-restart'

projectSettingsTest(
  'BW milestones: real editing, pointer drag, source return and safe submit failure @headful',
  async ({ workbenchPage, seededRepoPath, electronApp }, testInfo) => {
    projectSettingsTest.setTimeout(600_000)
    const material = await verifyMilestones(workbenchPage, seededRepoPath, testInfo)
    await verifyMilestoneRestart(electronApp, testInfo, material)
  }
)
