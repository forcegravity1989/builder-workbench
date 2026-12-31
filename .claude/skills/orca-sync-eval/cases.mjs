import { terminalSplit } from './terminal-split.mjs'
import { experimentCases } from './experiment-cases.mjs'
import { knowledgeEdit } from './knowledge-edit.mjs'
import { appearanceTheme } from './appearance-theme.mjs'
import { cycleCases } from './cycle-cases.mjs'
import { helpCases } from './help-group.mjs'
import { wallCases } from './wall-cases.mjs'
import { sidebarCases } from './sidebar-group.mjs'
import { versionIdentity } from './version-identity.mjs'
import { feedback, feedbackNotices } from './feedback.mjs'
import { scroll } from './scroll.mjs'
import { sidebar } from './sidebar.mjs'
import { favorites } from './favorites.mjs'
import { trayDraft } from './tray.mjs'
import { browserPlacement, refresh } from './browser.mjs'
import { copyLink, permissions } from './sharing.mjs'
import { clone } from './clone.mjs'
import { navigation } from './navigation.mjs'
import { annotate } from './annotate.mjs'
import { favicon } from './favicon.mjs'
import { antigravityCases } from './antigravity-cases.mjs'
import { checkDraftCancellation } from './team-live.mjs'
export const cases = {
  M086: checkDraftCancellation,
  ...experimentCases,
  ...helpCases,
  ...wallCases,
  ...sidebarCases,
  ...antigravityCases,
  ...cycleCases,
  M004: versionIdentity,
  M013: knowledgeEdit,
  M014: appearanceTheme,
  M016: feedback,
  M153: terminalSplit,
  M139: feedbackNotices,
  M041: sidebar,
  M103: scroll,
  M147: favorites,
  M148: trayDraft,
  M098: favicon,
  M102: annotate,
  M015: navigation,
  M096: browserPlacement,
  M099: refresh,
  M084: copyLink,
  M091: permissions,
  M026: clone
}
