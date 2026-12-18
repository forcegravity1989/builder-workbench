import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { hint } from './host'
import OnboardingFlow from '@/components/onboarding/OnboardingFlow'
import '@/assets/main.css'
import '@/workbench/workbench-tokens.css'
window.api = {
  settings: { previewGhosttyImport: async () => ({ found: false }) },
  shell: { openUrl: hint, pickAudio: hint },
  notifications: {
    getPermissionStatus: async () => ({ platform: 'win32', supported: false }),
    playSound: async () => {
      hint()
      return { played: true }
    }
  }
}
function Demo() {
  const [end, finish] = useState('')
  return end ? (
    <center style={{ marginTop: '35vh' }}>
      <h1>{end} · 向导预览结束</h1>
      <button onClick={() => location.reload()}>重新体验</button>
    </center>
  ) : (
    <OnboardingFlow onboarding={{ lastCompletedStep: 0 }} onOnboardingChange={finish} />
  )
}
createRoot(document.querySelector('#demo')).render(<Demo />)
