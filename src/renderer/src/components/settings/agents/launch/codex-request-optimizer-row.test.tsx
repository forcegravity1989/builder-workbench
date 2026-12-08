// @vitest-environment happy-dom

import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  CodexRequestOptimizerPatch,
  CodexRequestOptimizerState
} from '../../../../../../shared/workbench/codex-request-optimizer'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CodexRequestOptimizationSetting } from '@/workbench/settings/CodexRequestOptimizationSetting'
import { AgentCatalogRow } from './AgentCatalogRow'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function CodexRow(): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  return (
    <TooltipProvider>
      <AgentCatalogRow
        agentId="codex"
        label="Codex"
        homepageUrl=""
        defaultCmd="codex"
        defaultArgs=""
        defaultEnv={{}}
        isDetected
        isEnabled
        cmdOverride={undefined}
        argsOverride=""
        envOverride={{}}
        onSetEnabled={vi.fn()}
        onSaveOverride={vi.fn()}
        onSaveArgs={vi.fn()}
        onSaveEnv={vi.fn()}
        expanded={expanded}
        onExpandedChange={setExpanded}
        requestOptimization={<CodexRequestOptimizationSetting />}
      />
    </TooltipProvider>
  )
}

it('edits request optimization inside Codex details and recovers the actual shared settings after a failed update', async () => {
  let saved: CodexRequestOptimizerState = {
    enabled: false,
    budgetBytes: 1_000_000,
    isolatedVision: true
  }
  const read = vi.fn(async () => ({ ...saved }))
  const apply = vi.fn(async (patch: CodexRequestOptimizerPatch) => {
    saved = { ...saved, ...patch }
    return { ...saved }
  })
  vi.stubGlobal('api', { ...window.api, codexRequestOptimizer: { read, apply } })
  render(<CodexRow />)

  expect(read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Show Codex details' }))
  const master = await screen.findByRole('switch', { name: 'Request optimization' })
  expect(master.getAttribute('aria-checked')).toBe('false')
  expect(screen.queryByRole('spinbutton')).toBeNull()

  let finishEnable!: () => void
  apply.mockImplementationOnce(
    (patch) =>
      new Promise((resolve) => {
        finishEnable = () => {
          saved = { ...saved, ...patch }
          resolve({ ...saved })
        }
      })
  )
  fireEvent.click(master)
  const budget = await screen.findByRole('spinbutton', { name: 'Maximum request size' })
  expect((budget as HTMLInputElement).value).toBe('1000000')
  expect(screen.getByRole('status').textContent).toBe('Enabling…')
  expect((budget as HTMLInputElement).disabled).toBe(true)
  finishEnable()
  await waitFor(() => expect((budget as HTMLInputElement).disabled).toBe(false))
  fireEvent.change(budget, { target: { value: '1500000' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => {
    expect(apply).toHaveBeenLastCalledWith({ budgetBytes: 1_500_000 })
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  apply.mockRejectedValueOnce(new Error('The configuration changed.'))
  fireEvent.click(screen.getByRole('switch', { name: 'Isolated image analysis' }))
  expect((await screen.findByRole('alert')).textContent).toContain('The configuration changed.')
  expect(screen.queryByRole('switch', { name: 'Request optimization' })).toBeNull()
  // Another client can change the shared configuration while this pane is open.
  saved = { ...saved, isolatedVision: false }
  fireEvent.click(screen.getByRole('button', { name: 'Read again' }))
  expect(
    (await screen.findByRole('switch', { name: 'Isolated image analysis' })).getAttribute(
      'aria-checked'
    )
  ).toBe('false')
  expect(read).toHaveBeenCalledTimes(2)

  fireEvent.click(screen.getByRole('button', { name: 'Hide Codex details' }))
  read.mockRejectedValueOnce(new Error('Service unavailable.'))
  fireEvent.click(screen.getByRole('button', { name: 'Show Codex details' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Service unavailable.')
  apply.mockRejectedValueOnce(new Error('Could not restore configuration.'))
  fireEvent.click(screen.getByRole('button', { name: 'Restore original configuration' }))
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not restore configuration.'
  )
  expect(apply).toHaveBeenLastCalledWith({ enabled: false })
  fireEvent.click(screen.getByRole('button', { name: 'Restore original configuration' }))
  expect(
    (await screen.findByRole('switch', { name: 'Request optimization' })).getAttribute(
      'aria-checked'
    )
  ).toBe('false')
  expect(screen.queryByRole('button', { name: 'Restore original configuration' })).toBeNull()
  expect(screen.queryByRole('spinbutton')).toBeNull()
})
