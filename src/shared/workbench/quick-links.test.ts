import { expect, it } from 'vitest'
import {
  defaultQuickLinks,
  mergeDefaultQuickLinks,
  resolveQuickLinksAccountStatus,
  type QuickLink
} from './quick-links'

const custom: QuickLink = {
  id: 'custom-w3',
  name: 'My W3',
  url: 'https://w3.huawei.com/'
}

it('adds the W3 and meeting defaults without duplicating or replacing custom links', () => {
  const links = mergeDefaultQuickLinks(
    [custom],
    defaultQuickLinks({
      state: 'signed-in',
      sessionProfileId: 'p',
      sessionPartition: 'persist:w3',
      identity: null
    })
  )
  expect(links).toHaveLength(2)
  expect(links[0]).toEqual(custom)
  expect(links[1]).toMatchObject({ name: '会议空间', url: 'https://w3.huawei.com/emeeting/#/' })
})

it('uses a directly usable login entry when account status is not signed in', () => {
  expect(defaultQuickLinks({ state: 'signed-out' })[0]).toMatchObject({
    name: 'W3 登录',
    url: 'https://w3.huawei.com/next/indexa.html'
  })
  expect(defaultQuickLinks(null)[0]).toMatchObject({
    name: 'W3 登录',
    url: 'https://w3.huawei.com/next/indexa.html'
  })
})

it('returns unknown status when the W3 account API is unavailable', async () => {
  await expect(resolveQuickLinksAccountStatus(undefined)).resolves.toBeNull()
  await expect(resolveQuickLinksAccountStatus({})).resolves.toBeNull()
})
