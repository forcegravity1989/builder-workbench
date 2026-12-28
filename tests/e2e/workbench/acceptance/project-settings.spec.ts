import {
  projectSettingsTest,
  verifyProjectSettings
} from '../../app-fixtures/workbench-project-settings'

import { verifyWallProjectGroupAdmission } from '../../app-fixtures/workbench-project-group-admission'

projectSettingsTest(
  'BW project settings: reviewed edits, conflict protection and filesystem read-back',
  async ({ workbenchPage, electronApp, seededRepoPath }, testInfo) => {
    projectSettingsTest.setTimeout(300_000)
    await verifyProjectSettings(workbenchPage, seededRepoPath, testInfo)
    await verifyWallProjectGroupAdmission(workbenchPage, electronApp, seededRepoPath, testInfo)
  }
)
