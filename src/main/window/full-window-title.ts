import { MONICA_DISPLAY_NAME } from '../../shared/i18n/monica-display-name'
import { translateMain } from '../i18n/main-i18n'
import { isWorkbenchProduct } from '../startup/workbench-product'

export function formatFullWindowTitle(title?: string): string {
  if (process.platform === 'win32' && isWorkbenchProduct()) {
    return title ? `${title} — ${MONICA_DISPLAY_NAME}` : MONICA_DISPLAY_NAME
  }
  return title ? translateMain('menu.windowTitleFormat', '{{title}} — Orca', { title }) : 'Orca'
}
