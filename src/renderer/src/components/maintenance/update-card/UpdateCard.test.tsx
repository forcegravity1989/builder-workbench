// @vitest-environment happy-dom
import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { UpdateCard } from './UpdateCard'

const state = vi.hoisted(() => ({
  updateStatus: { state: 'available', version: '2.0.0' },
  updateReassuranceSeen: true,
  updateChangelog: null,
  retainedUpdateTarget: null
}))
vi.mock('../../../store/index', () => ({
  useAppStore: (select: (value: typeof state) => unknown) => select(state)
}))
vi.mock('@/workbench/is-workbench-shell', () => ({ isWorkbenchShell: () => true }))
vi.mock('@/hooks/theme/usePrefersReducedMotion', () => ({ usePrefersReducedMotion: () => true }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

it('waits for an explicit restart after a Monica card download', () => {
  const download = vi.fn()
  const quitAndInstall = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('api', { updater: { download, quitAndInstall } })
  const card = render(<UpdateCard />)
  try {
    fireEvent.click(card.getByRole('button', { name: 'Update' }))
    expect(download).toHaveBeenCalledOnce()
    for (const next of ['downloading', 'downloaded']) {
      state.updateStatus = { state: next, version: '2.0.0' }
      card.rerender(<UpdateCard />)
    }
    expect(quitAndInstall).not.toHaveBeenCalled()
    fireEvent.click(card.getByRole('button', { name: 'Restart to Update' }))
    expect(quitAndInstall).toHaveBeenCalledOnce()
  } finally {
    card.unmount()
    vi.unstubAllGlobals()
  }
})
