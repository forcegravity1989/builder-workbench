import { execFileSync } from 'node:child_process'

const refs = process.argv.slice(2)
if (refs.length < 3 || refs.length > 4) {
  throw new Error('Usage: node inventory.mjs OLD_ORCA MONICA_MAIN NEW_ORCA [PR_HEAD]')
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function readTree(commit) {
  const entries = new Map()
  for (const row of git('ls-tree', '-rz', commit).split('\0')) {
    if (!row) {
      continue
    }
    const tab = row.indexOf('\t')
    entries.set(row.slice(tab + 1), row.slice(0, tab))
  }
  return entries
}

const commits = refs.map((ref) =>
  git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim()
)
const [base, monica, upstream, candidate] = commits.map(readTree)
const mergeBases = git('merge-base', '--all', commits[0], commits[1]).trim().split(/\s+/)
const ancestor = mergeBases.length === 1 ? readTree(mergeBases[0]) : null
const paths = new Set([
  ...base.keys(),
  ...monica.keys(),
  ...upstream.keys(),
  ...(candidate?.keys() ?? [])
])
const rows = []
for (const path of [...paths].sort()) {
  const original = base.get(path)
  const ours = monica.get(path)
  const theirs = upstream.get(path)
  const unchanged = original === ours && original === theirs
  if (unchanged && (!candidate || candidate.get(path) === ours)) {
    continue
  }
  let group
  if (unchanged) {
    group = 'candidate-only'
  } else if (ours === theirs) {
    group = 'same-result'
  } else if (original === theirs) {
    group = 'monica-only'
  } else if (original === ours) {
    group = 'upstream-only'
  } else if (!ours) {
    group = 'monica-removed'
  } else if (!theirs) {
    group = 'upstream-removed'
  } else {
    group = 'both-edited'
  }
  const row = { path, group, modifiedOriginal: Boolean(original && ours && original !== ours) }
  if (ancestor && row.modifiedOriginal) {
    const common = ancestor.get(path)
    if (ours === common) {
      row.lineage = 'monica-matches-ancestor'
    } else if (original === common) {
      row.lineage = 'old-orca-matches-ancestor'
    } else if (!common) {
      row.lineage = 'absent-at-ancestor'
    } else {
      row.lineage = 'both-diverged-from-ancestor'
    }
  }
  if (candidate) {
    const result = candidate.get(path)
    if (ours === theirs && result === theirs) {
      row.candidateResult = 'both-match'
    } else if (result === ours) {
      row.candidateResult = 'monica'
    } else if (result === theirs) {
      row.candidateResult = theirs ? 'upstream' : 'removed-upstream'
    } else if (!result) {
      row.candidateResult = 'removed-in-candidate'
    } else {
      row.candidateResult = 'adapted'
    }
  }
  if (candidate && original === theirs) {
    row.preserved = candidate.get(path) === ours
  }
  rows.push(row)
}
console.log(JSON.stringify({ commits, mergeBases, rows }, null, 2))
