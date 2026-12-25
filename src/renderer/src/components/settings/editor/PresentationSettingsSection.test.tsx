// @vitest-environment happy-dom
import { fireEvent, render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { PresentationSettingsSection } from './PresentationSettingsSection'

describe('PresentationSettingsSection', () => {
  it('updates PPT preview settings and invokes presentation cache clear IPC', async () => {
    const settings = getDefaultSettings('/tmp')
    const updateSettings = vi.fn()
    const clearCacheMock = vi
      .fn()
      .mockResolvedValue({ ok: true, removedFiles: 3, freedBytes: 4096 })

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        presentation: {
          checkOffice: vi.fn(),
          convertToPdf: vi.fn(),
          clearCache: clearCacheMock
        }
      }
    })

    const { getByTestId, findByText } = render(
      <PresentationSettingsSection settings={settings} updateSettings={updateSettings} />
    )

    const enableSwitch = getByTestId('setting-ppt-enabled').querySelector('button')
    expect(enableSwitch).not.toBeNull()
    if (enableSwitch) {
      fireEvent.click(enableSwitch)
    }
    expect(updateSettings).toHaveBeenCalledWith({ presentationPreviewEnabled: false })

    const officeHdBtn = Array.from(
      getByTestId('setting-ppt-render-mode').querySelectorAll('button')
    ).find((btn) => btn.textContent?.includes('Office HD'))
    expect(officeHdBtn).toBeDefined()
    if (officeHdBtn) {
      fireEvent.click(officeHdBtn)
    }
    expect(updateSettings).toHaveBeenCalledWith({ presentationDefaultRenderMode: 'office-hd' })

    const hotspotsSwitch = getByTestId('setting-ppt-hotspots').querySelector('button')
    expect(hotspotsSwitch).not.toBeNull()
    if (hotspotsSwitch) {
      fireEvent.click(hotspotsSwitch)
    }
    expect(updateSettings).toHaveBeenCalledWith({ presentationShowHotspotsByDefault: false })

    fireEvent.click(getByTestId('setting-ppt-clear-cache'))
    await waitFor(() => expect(clearCacheMock).toHaveBeenCalledTimes(1))
    expect(await findByText(/Cleared 3 cached file/)).toBeTruthy()
  })
})
