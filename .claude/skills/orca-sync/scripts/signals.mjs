import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Intersect additions O→side and removals side→C in the same side's coordinates.
// The result is a search index, never a conclusion about behavior.
const cwd = fileURLToPath(new URL('../../../../', import.meta.url))
const git = (...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const args = process.argv.slice(2)
assert(args.length === 4, 'signals.mjs O B N C')
const [o, b, n, c] = args.map((ref) =>
  git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim()
)
function lines(from, to, marker, visit) {
  const diff = git(
    '-c',
    'core.quotePath=false',
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '-U0',
    from,
    to,
    '--'
  )
  let path
  let number
  let left = 0
  let header = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      path = undefined
      header = true
      left = 0
    } else if (left && line[0] === marker) {
      if (path) {
        visit(path, number, line.slice(1))
      }
      number++
      left--
    } else if (line.startsWith('@@ ')) {
      header = false
      const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      assert(range, '无法读取差异范围')
      const offset = marker === '+' ? 3 : 1
      number = Number(range[offset])
      left = Number(range[offset + 1] ?? 1)
    } else if (header && line.startsWith(`${marker.repeat(3)} `)) {
      const name = line.slice(4).replace(/\t$/, '')
      if (name !== '/dev/null') {
        assert(/^[ab]\//.test(name), `路径须回原始差异核对 ${name}`)
        path = name.slice(2)
      }
    }
  }
}
for (const [side, ref] of [
  ['B', b],
  ['N', n]
]) {
  const added = new Map()
  lines(o, ref, '+', (path, number) => {
    if (!added.has(path)) {
      added.set(path, new Set())
    }
    added.get(path).add(number)
  })
  lines(ref, c, '-', (path, number, text) => {
    if (added.get(path)?.has(number)) {
      process.stdout.write(`${JSON.stringify({ side, path, number, text })}\n`)
    }
  })
}
