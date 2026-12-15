import { trayDraft } from './tray.mjs'
import { browserPlacement, refresh } from './browser.mjs'
import { copyLink, permissions } from './sharing.mjs'
import { clone } from './clone.mjs'
import { navigation } from './navigation.mjs'
import { annotate } from './annotate.mjs'
import { favicon } from './favicon.mjs'
export const cases = {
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
