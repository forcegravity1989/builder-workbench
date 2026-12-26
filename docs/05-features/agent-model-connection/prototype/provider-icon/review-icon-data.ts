import type {
  ProviderIconRequest,
  ProviderIconSource
} from '../../../../../src/shared/workbench/provider-icon'

export const reviewNetwork = { fail: false }

export async function previewRemoteIcon({
  url
}: ProviderIconRequest): Promise<ProviderIconSource | null> {
  const fail = reviewNetwork.fail
  await new Promise((resolve) => window.setTimeout(resolve, 720))
  const address = new URL(url)
  if (
    fail ||
    address.protocol !== 'https:' ||
    /(?:^|\.)(?:localhost|local|internal|invalid)$/u.test(address.hostname)
  ) {
    return null
  }
  // These images are fixtures; the review host never requests a supplied address.
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const cx = canvas.getContext('2d')!
  const alternate = address.hostname.includes('northstar')
  cx.fillStyle = alternate ? '#5b37a6' : '#146651'
  cx.roundRect(0, 0, 64, 64, 13)
  cx.fill()
  cx.strokeStyle = '#fff'
  cx.lineWidth = 4
  cx.lineCap = 'round'
  cx.lineJoin = 'round'
  cx.beginPath()
  cx.moveTo(16, 32)
  cx.lineTo(32, 18)
  cx.lineTo(48, 32)
  cx.lineTo(32, 46)
  cx.closePath()
  cx.stroke()
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  return png ? { bytes: new Uint8Array(await png.arrayBuffer()) } : null
}
