import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { requireFixture } from './support.mjs'

const fixtureNames = {
  M024: ['picked-git', 'picked-folder'],
  M028: ['alpha', 'beta', 'bad'],
  M029: ['source-seed', 'target-seed', 'group-new'],
  M030: ['alpha'],
  M032: ['alpha'],
  M141: ['same-one', 'same-two'],
  M159: ['alpha']
}

const valid =
  '# synthetic note must stay\nname = "Alpha Charter"\nowner = "Synthetic Owner"\nbrief = "Original brief"\nbenchmark = "Fixture benchmark"\nopportunity = "Fixture direction"\n\n[chat]\ngroup_id = "synthetic-chat"\n\n[extra]\nretained = "verbatim"\n'
function makeRepositories(output, selected) {
  const fixtures = []
  const config = path.join(output, 'empty.gitconfig')
  const template = path.join(output, 'git-template')
  writeFileSync(config, '[protocol]\n  allow = never\n')
  mkdirSync(template)
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: config,
    GIT_TERMINAL_PROMPT: '0',
    GIT_TEMPLATE_DIR: template
  }
  const git = (cwd, ...args) =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim()
  for (const [name, kind] of [
    ['alpha', 'git'],
    ['beta', 'git'],
    ['bad', 'git'],
    ['source-seed', 'git'],
    ['target-seed', 'git'],
    ['group-new', 'git'],
    ['picked-git', 'git'],
    ['picked-folder', 'folder'],
    ['same-one', 'git'],
    ['same-two', 'git']
  ]) {
    if (!fixtureNames[selected].includes(name)) {
      continue
    }
    const root = path.join(output, name)
    mkdirSync(root)
    writeFileSync(path.join(root, 'marker.txt'), `fixture ${name}\n`)
    if (kind === 'git') {
      git(root, 'init', '-b', 'main')
      git(root, 'config', 'user.name', 'Synthetic Project Wall')
      git(root, 'config', 'user.email', 'synthetic@example.invalid')
      if (name === 'alpha' || name === 'bad') {
        mkdirSync(path.join(root, '.bw'))
        writeFileSync(
          path.join(root, '.bw', 'project.toml'),
          name === 'alpha' ? valid : Buffer.from([0, 1, 2, 3, 0, 255])
        )
        if (name === 'alpha' && ['M030', 'M032'].includes(selected)) {
          writeFileSync(
            path.join(root, '.bw', 'milestones.json'),
            JSON.stringify({
              schema_version: 4,
              milestones: [
                { id: 'synthetic-date', date: '2026-12-17', outcome: 'Synthetic formal milestone' }
              ],
              features: []
            })
          )
        }
      }
      git(root, 'add', '.')
      git(root, 'commit', '-m', 'Synthetic project-wall fixture')
    }
    fixtures.push({ name, kind, root })
  }
  return { fixtures, git }
}

export async function prepareFixture({ config, page }, selected) {
  const active = await page.evaluate(() => {
    const state = window.__store.getState()
    return {
      profile: state.activeOrcaProfileId,
      repos: state.repos.length,
      groups: state.projectGroups.length,
      filters: state.filterRepoIds.length
    }
  })
  requireFixture(
    active.profile === config.profile &&
      active.repos === 0 &&
      active.groups === 0 &&
      active.filters === 0,
    'The selected profile must have zero projects, groups and project filters'
  )
  const output = mkdtempSync(
    path.join(path.resolve(config.output, config.stage, selected), 'wall-fixture-')
  )
  const { fixtures, git } = makeRepositories(output, selected)
  return { output, fixtures, git }
}
