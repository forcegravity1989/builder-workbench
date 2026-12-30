import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { test } from '@playwright/test'
import { z } from 'zod'

const report = z.object({
  success: z.literal(true),
  numPassedTests: z.literal(1),
  testResults: z
    .array(
      z.object({
        name: z.string(),
        assertionResults: z.array(
          z.object({
            fullName: z.string(),
            status: z.string(),
            ancestorTitles: z.array(z.string()),
            title: z.string()
          })
        )
      })
    )
    .length(1)
})

// A green process alone can mean zero matches or a pending platform-only test.
export async function verifyVitest(file: string, ...titles: [string, ...string[]]) {
  const output = test.info().outputPath('vitest.json')
  const fullName = titles.join(' ')
  const pattern = titles.join(' > ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await promisify(execFile)(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      '--config',
      'config/vitest.config.ts',
      file,
      '--no-file-parallelism',
      '--testNamePattern',
      `^${pattern}$`,
      '--reporter=json',
      '--outputFile',
      output
    ],
    { windowsHide: true, timeout: 60000 }
  )
  const data = report.parse(JSON.parse(await readFile(output, 'utf8')))
  const result = data.testResults[0]
  const matches = result.assertionResults.filter((r) => r.fullName === fullName)
  if (
    path.relative(file, result.name) !== '' ||
    matches.length !== 1 ||
    matches[0].status !== 'passed' ||
    JSON.stringify([...matches[0].ancestorTitles, matches[0].title]) !== JSON.stringify(titles)
  ) {
    throw new Error('未找到指定文件中唯一通过的目标检查')
  }
  await test.info().attach('既有检查', {
    body: JSON.stringify({ file, fullName, status: matches[0].status }),
    contentType: 'application/json'
  })
}
