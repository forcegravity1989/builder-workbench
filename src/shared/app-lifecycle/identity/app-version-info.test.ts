import { describe, expect, it } from 'vitest'
import { resolveAppVersionInfo } from './app-version-info'

const workbench = {
  isWorkbench: true,
  isPackaged: true,
  appVersion: '1.2.1',
  upstreamVersion: '1.4.272',
  developmentProductVersion: '1.2.0'
}

describe('独立产品与上游版本协议', () => {
  it('正式包使用安装产品版，更新比较不混入上游基线', () => {
    expect(resolveAppVersionInfo(workbench)).toEqual({
      product: 'monica',
      productVersion: '1.2.1',
      upstreamVersion: '1.4.272',
      runtime: 'packaged'
    })
    expect(
      resolveAppVersionInfo({ ...workbench, appVersion: '1.2.2-rc.20261201.1' }).productVersion
    ).toBe('1.2.2-rc.20261201.1')
  })

  it('开发壳使用独立产品输入并显式标记，缺失或无效版本不借用上游', () => {
    const development = {
      ...workbench,
      isPackaged: false,
      appVersion: '1.4.272',
      developmentProductVersion: '1.2.1'
    }
    expect(resolveAppVersionInfo(development)).toEqual({
      product: 'monica',
      productVersion: '1.2.1',
      upstreamVersion: '1.4.272',
      runtime: 'development'
    })
    expect(
      resolveAppVersionInfo({ ...development, developmentProductVersion: undefined }).productVersion
    ).toBeNull()
    expect(
      resolveAppVersionInfo({ ...workbench, appVersion: 'bad', upstreamVersion: 'bad' })
    ).toMatchObject({ productVersion: null, upstreamVersion: null })
  })

  it('原生 Orca 保持自身版本且不显示 Monica，web 不冒充桌面安装版', () => {
    expect(
      resolveAppVersionInfo({ ...workbench, isWorkbench: false, appVersion: '1.4.273' })
    ).toEqual({
      product: 'orca',
      productVersion: '1.4.273',
      upstreamVersion: '1.4.273',
      runtime: 'packaged'
    })
    expect(resolveAppVersionInfo({ ...workbench, appVersion: 'web', runtime: 'web' })).toEqual({
      product: 'monica',
      productVersion: null,
      upstreamVersion: null,
      runtime: 'web'
    })
  })
})
