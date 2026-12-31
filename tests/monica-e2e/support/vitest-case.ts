import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { test } from '@playwright/test'
import { z } from 'zod'

const report = z.object({
  success: z.literal(true),
  numPassedTests: z.number().int().positive(),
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
  return verifyVitestGroup(file, [titles])
}

type TestName = [string, ...string[]]

// Run the two sides of a rule together, keeping every requested name in the report.
export async function verifyVitestGroup(
  file: string,
  names: TestName[],
  { timeoutMs = 60000 }: { timeoutMs?: number } = {}
) {
  const output = test.info().outputPath('vitest.json')
  const targets = names.map((titles) => titles.join(' '))
  if (!names.length || new Set(targets).size !== names.length) {
    throw new Error('须指定不重复的检查名称')
  }
  const pattern = names
    .map((titles) => titles.join(' > ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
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
      `^(?:${pattern})$`,
      '--reporter=json',
      '--outputFile',
      output
    ],
    { windowsHide: true, timeout: timeoutMs }
  )
  const data = report.parse(JSON.parse(await readFile(output, 'utf8')))
  const result = data.testResults[0]
  if (path.relative(file, result.name) !== '' || data.numPassedTests !== names.length) {
    throw new Error('检查文件或通过数与指定范围不符')
  }
  for (const [index, titles] of names.entries()) {
    const fullName = targets[index]
    const matches = result.assertionResults.filter((r) => r.fullName === fullName)
    if (
      matches.length !== 1 ||
      matches[0].status !== 'passed' ||
      JSON.stringify([...matches[0].ancestorTitles, matches[0].title]) !== JSON.stringify(titles)
    ) {
      throw new Error(`未找到唯一通过的目标检查 ${fullName}`)
    }
    await test.info().attach('既有检查', {
      body: JSON.stringify({ file, fullName, status: matches[0].status }),
      contentType: 'application/json'
    })
  }
}
