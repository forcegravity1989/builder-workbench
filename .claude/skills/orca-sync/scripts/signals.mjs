import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Intersect additions O→side and removals side→C in the same side's coordinates.
// The result is a search index, never a conclusion about behavior.
const cwd = fileURLToPath(new URL('../../../../', import.meta.url))
const git = (...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const args = process.argv.slice(2)
const pack = args.at(-1) === '--pack'
const blind = args.at(-1) === '--blind'
if (pack || blind) {
  args.pop()
}
assert(args.length === 4, 'signals.mjs O B N C [--pack|--blind]')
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
    '--inter-hunk-context=0',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '-U0',
    from,
    to,
    '--',
    ...(blind ? ['src/', 'native/', 'config/scripts/'] : [])
  )
  let path
  let number
  let left = 0
  let header = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      assert.equal(left, 0, '差异块不完整')
      path = undefined
      header = true
      left = 0
    } else if (left && (line[0] === marker || line[0] === ' ')) {
      if (path && line[0] === marker) {
        visit(path, number, line.slice(1))
      }
      number++
      left--
    } else if (line.startsWith('@@ ')) {
      assert.equal(left, 0, '差异块不完整')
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
        if (
          blind &&
          !/^(src|native|config\/scripts)\/.+\.(tsx?|jsx?|[cm][jt]s|cpp|h|rs|swift|css)$/.test(path)
        ) {
          path = undefined
        }
      }
    }
  }
  assert.equal(left, 0, '末尾差异块不完整')
}
// Prioritize missing lines inside surviving source files. Keep the full index
// separate: deletion, rename, tests, localization and generated output still matter.
function packetWriter(candidate) {
  const paths = new Set(git('ls-tree', '-rz', '--name-only', candidate).split('\0'))
  const files = new Map()
  let total = 0
  let selected = 0
  function collect(row) {
    total++
    const { path, text } = row
    if (
      !paths.has(path) ||
      !/^(src|config\/scripts|native)\//.test(path) ||
      !/\.(tsx?|[cm]?js|jsx|cpp|json)$/.test(path) ||
      /\.test\.|__tests__|\.spec\.|fixture|locale|\bi18n\b|generated/.test(path) ||
      !/[a-zA-Z]/.test(text) ||
      /^\s*(?:\/\/|\*|import )/.test(text)
    ) {
      return
    }
    const rows = files.get(path) ?? []
    rows.push([row.side, row.number, text.trim()])
    files.set(path, rows)
    selected++
  }
  function finish() {
    const batches = []
    let size = 0
    for (const path of [...files.keys()].sort()) {
      const rows = files.get(path)
      if (!batches.length || batches.at(-1).length >= 20 || size + rows.length > 150) {
        batches.push([])
        size = 0
      }
      batches.at(-1).push({ path, rows })
      size += rows.length
    }
    console.log(
      JSON.stringify({ commits: [o, b, n, c], total, selected, files: files.size, batches })
    )
  }
  return { collect, finish }
}
const packets = pack ? packetWriter(c) : null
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
      const row = { side, path, number, text }
      if (packets) {
        packets.collect(row)
      } else {
        process.stdout.write(`${JSON.stringify(row)}\n`)
      }
    }
  })
}
packets?.finish()
