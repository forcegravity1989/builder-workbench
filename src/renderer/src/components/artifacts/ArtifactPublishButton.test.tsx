// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ArtifactPublishButton } from './ArtifactPublishButton'
import { copyArtifactLink } from './artifact-link-actions'
import {
  publishArtifactFromSurface,
  type ArtifactRequestSource,
  type PreparedArtifactRequest
} from './artifact-publish-flow'
import { getPublishedArtifactLink } from './artifact-published-link-client'

vi.mock('@/workbench/is-workbench-shell', () => ({
  isWorkbenchShell: () => true
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

vi.mock('@/lib/orca-team-policy', () => ({
  useOrcaTeamFeatureBlocked: () => false
}))

vi.mock('@/store/index', () => ({
  useAppStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      orcaProfileAuthStatus: null,
      settings: null
    })
}))

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    openSettingsPage: vi.fn(),
    openSettingsTarget: vi.fn()
  }
}))

vi.mock('./artifact-published-link-client', () => ({
  getPublishedArtifactLink: vi.fn()
}))

vi.mock('./artifact-publish-flow', () => ({
  publishArtifactFromSurface: vi.fn()
}))

vi.mock('./artifact-link-actions', () => ({
  copyArtifactLink: vi.fn(),
  openArtifactInBrowser: vi.fn()
}))

const SAMPLE_REQUEST = {
  sourceKey: 'file:///demo/report.html',
  fileName: 'report.html',
  contentType: 'text/html' as const,
  content: '<h1>Report</h1>'
}

const createRequest: ArtifactRequestSource = async () => SAMPLE_REQUEST

function renderOpenButton(sourceKey = SAMPLE_REQUEST.sourceKey): void {
  render(
    <TooltipProvider>
      <ArtifactPublishButton
        sourceKey={sourceKey}
        createRequest={createRequest}
        open={true}
        onOpenChange={vi.fn()}
      />
    </TooltipProvider>
  )
}

describe('ArtifactPublishButton auto-copy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(copyArtifactLink).mockResolvedValue(true)
  })

  afterEach(() => {
    cleanup()
  })

  it('auto-copies and marks copied after first-time share succeeds', async () => {
    vi.mocked(getPublishedArtifactLink).mockResolvedValue(null)
    vi.mocked(publishArtifactFromSurface).mockResolvedValue({
      shareUrl: 'https://share.example.test/s/first-1'
    })

    renderOpenButton()

    const generateButton = await screen.findByRole('button', { name: 'Generate link' })
    fireEvent.click(generateButton)

    await waitFor(() => {
      expect(copyArtifactLink).toHaveBeenCalledWith('https://share.example.test/s/first-1', {
        showSuccessToast: true
      })
    })
    expect(copyArtifactLink).toHaveBeenCalledTimes(1)
    expect(screen.getByText('https://share.example.test/s/first-1')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Artifact link copied' })).toBeTruthy()
  })

  it('auto-copies after updating an existing shared artifact', async () => {
    vi.mocked(getPublishedArtifactLink).mockResolvedValue('https://share.example.test/s/existing-1')
    vi.mocked(publishArtifactFromSurface).mockResolvedValue({
      shareUrl: 'https://share.example.test/s/existing-2'
    })

    renderOpenButton()

    const updateButton = await screen.findByRole('button', { name: 'Update shared content' })
    fireEvent.click(updateButton)

    await waitFor(() => {
      expect(copyArtifactLink).toHaveBeenCalledWith('https://share.example.test/s/existing-2', {
        showSuccessToast: true
      })
    })
    expect(copyArtifactLink).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('https://share.example.test/s/existing-1')).toBeNull()
    expect(screen.getByText('https://share.example.test/s/existing-2')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Artifact link copied' })).toBeTruthy()
  })

  it('auto-copies after confirming a held first-time share', async () => {
    vi.mocked(getPublishedArtifactLink).mockResolvedValue(null)
    const prepared: PreparedArtifactRequest = {
      request: SAMPLE_REQUEST,
      notice: 'Missing image will be omitted.'
    }
    vi.mocked(publishArtifactFromSurface)
      .mockImplementationOnce(async (_src, hold) => {
        hold?.(prepared)
        return null
      })
      .mockResolvedValueOnce({
        shareUrl: 'https://share.example.test/s/held-1'
      })

    renderOpenButton()

    fireEvent.click(await screen.findByRole('button', { name: 'Generate link' }))
    const confirmButton = await screen.findByRole('button', { name: 'Continue sharing' })
    expect(copyArtifactLink).not.toHaveBeenCalled()

    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(copyArtifactLink).toHaveBeenCalledWith('https://share.example.test/s/held-1', {
        showSuccessToast: true
      })
    })
    expect(screen.getByRole('button', { name: 'Artifact link copied' })).toBeTruthy()
  })

  it('keeps the published link visible when clipboard copy fails', async () => {
    vi.mocked(getPublishedArtifactLink).mockResolvedValue(null)
    vi.mocked(publishArtifactFromSurface).mockResolvedValue({
      shareUrl: 'https://share.example.test/s/clipboard-fail'
    })
    vi.mocked(copyArtifactLink).mockResolvedValue(false)

    renderOpenButton()

    fireEvent.click(await screen.findByRole('button', { name: 'Generate link' }))

    await waitFor(() => {
      expect(copyArtifactLink).toHaveBeenCalledWith('https://share.example.test/s/clipboard-fail', {
        showSuccessToast: true
      })
    })
    expect(screen.getByText('https://share.example.test/s/clipboard-fail')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
  })

  it('does not touch clipboard when publishing fails', async () => {
    vi.mocked(getPublishedArtifactLink).mockResolvedValue(null)
    vi.mocked(publishArtifactFromSurface).mockResolvedValue(null)

    renderOpenButton()

    fireEvent.click(await screen.findByRole('button', { name: 'Generate link' }))

    await waitFor(() => {
      expect(publishArtifactFromSurface).toHaveBeenCalledTimes(1)
    })
    expect(copyArtifactLink).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Generate link' })).toBeTruthy()
  })
})
