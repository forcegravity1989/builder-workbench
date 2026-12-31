import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M003-04',
      title: '新建项目时避开安装位置，两个备用位置都不安全时留空',
      scene: '本机工作区为相对路径，或工作区旁的项目位置恰好是安装位置。',
      precondition:
        '在独立进程中以临时目录作用户目录，模拟没有 D 盘的 Monica，另设安全工作区作对照。',
      action: '计算新项目的父目录，逐个排除用户目录下的两个备用位置',
      expected:
        '安全目录取同级 projects，相对路径和冲突建议先用用户目录，再试文档目录，均不安全则留空。',
      conditions: ['project/fallback', 'project/empty'],
      scope: '只检查父目录计算，安装位置作为输入。未启动向导、创建项目或修改个人设置。'
    },
    async () => {
      const home = test.info().outputPath('home')
      const script = test.info().outputPath('parent.mjs')
      await mkdir(home, { recursive: true })
      // Isolate homedir() from the worker and preserve the product module's import.meta.url.
      await build({
        entryPoints: ['tests/monica-e2e/support/project-parent-fallback.ts'],
        platform: 'node',
        bundle: true,
        format: 'esm',
        outfile: script
      })
      const { stdout } = await promisify(execFile)(process.execPath, [script], {
        windowsHide: true,
        env: { ...process.env, HOME: home, USERPROFILE: home, WORKBENCH_SHELL: '1' }
      })
      const fallback = join(home, 'MonicaSpace', 'projects')
      expect(JSON.parse(stdout)).toEqual({
        home,
        control: join(home, 'team', 'projects'),
        relative: fallback,
        conflict: fallback,
        documents: join(home, 'Documents', 'MonicaSpace', 'projects'),
        empty: ''
      })
      return `实际父目录（用户目录记为 ~）${stdout.replaceAll(JSON.stringify(home).slice(1, -1), '~')}`
    }
  )
)
