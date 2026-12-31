import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const batch = 30
const assistants = new Set(['TYPE_AGENT_ASSISTANT', 'TYPE_ASSISTANT'])
const accountPattern = /^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/
const key = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '')

function cli(args) {
  const binary =
    process.platform === 'win32'
      ? process.env.PATH?.split(delimiter)
          .filter(isAbsolute)
          .flatMap((dir) => [
            join(dir, 'welink-cli.exe'),
            join(dir, 'node_modules/@welink/welink-cli/welink-cli.exe')
          ])
          .find(existsSync)
      : 'welink-cli'
  if (!binary) {
    throw new Error('unavailable')
  }
  return JSON.parse(
    execFileSync(binary, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    }),
    (field, value, context) =>
      field === 'groupId' && typeof value === 'number' ? (context?.source ?? String(value)) : value
  )
}

function details(accounts, call) {
  const profiles = new Map()
  for (let start = 0; start < accounts.length; start += batch) {
    const chunk = accounts.slice(start, start + batch)
    const { code, users } = call(['contact', 'detail', ...chunk])
    if (String(code) !== '0' || !Array.isArray(users)) {
      throw new Error('incomplete')
    }
    for (const user of users) {
      const ids = chunk.filter((account) =>
        [key(user.personAccount), key(user.w3Account)].includes(account)
      )
      if (ids.length !== 1) {
        throw new Error('incomplete')
      }
      const [id] = ids
      if (profiles.has(id) || !key(user.chineseName)) {
        throw new Error('incomplete')
      }
      profiles.set(id, user)
    }
  }
  if (profiles.size !== accounts.length) {
    throw new Error('incomplete')
  }
  return profiles
}

function candidates(members, name, call) {
  const all = [...members.keys()]
  if (all.length <= batch) {
    return details(all, call)
  }
  // Directory search can omit digital employees. Check those accounts separately.
  const result = call([
    'search',
    'person',
    '--text',
    name,
    '--page-size',
    String(batch)
  ]).search_cli_person
  const page = result?.pagination
  if (String(result?.code) !== '200' || !Array.isArray(result.data)) {
    throw new Error('incomplete')
  }
  if (page?.page !== 1 || page.totalPages !== 1 || page.totalRows !== result.data.length) {
    // Bound the fallback even when a common name spans hundreds of pages.
    if (all.length > batch * 3) {
      throw new Error('incomplete')
    }
    return details(all, call)
  }
  const bots = all.filter((id) => assistants.has(members.get(id).memberType))
  if (bots.length > batch * 3) {
    throw new Error('incomplete')
  }
  const profiles = details(bots, call)
  const seen = new Set()
  for (const user of result.data) {
    const id = key(user.w3account)
    if (!accountPattern.test(id) || !key(user.chineseName) || seen.has(id)) {
      throw new Error('incomplete')
    }
    seen.add(id)
    if (members.has(id) && !assistants.has(members.get(id).memberType)) {
      profiles.set(id, user)
    }
  }
  return profiles
}

function readMemory(file) {
  if (!existsSync(file)) {
    return {}
  }
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('invalid memory')
  }
  return data
}

export function resolveMember([group, self, name, ...rest], call = cli, dir = 'memory') {
  if (
    !group ||
    !/^\d+$/.test(group) ||
    typeof self !== 'string' ||
    !accountPattern.test(self) ||
    !key(name) ||
    /^\s*-|\p{Cc}|\/:um_begin/u.test(name) ||
    rest.length
  ) {
    return { status: 'invalid' }
  }
  const file = join(dir, `welink-mentions-${group}.json`)
  const cooldown = join(dir, 'welink-member-cooldown')
  try {
    const initial = readMemory(file)
    const cached = Object.entries(initial).filter(([, v]) => key(v?.name) === key(name))
    if (cached.length === 1) {
      const [account, v] = cached[0]
      const age = Date.now() - v.verifiedAt
      if (
        age >= 0 &&
        age < 60000 &&
        accountPattern.test(account) &&
        key(account) !== key(self) &&
        v.memberType
      ) {
        return { status: 'unique', account, memberType: v.memberType, source: 'cache' }
      }
    }
    if (existsSync(cooldown) && Number(readFileSync(cooldown, 'utf8')) > Date.now()) {
      return { status: 'limited' }
    }
    let calls = 0
    function query(args) {
      if (++calls > 3) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1400)
      }
      const data = call(args)
      if (
        [data?.code, data?.resultCode, data?.search_cli_person?.code].some(
          (code) => String(code) === '429'
        )
      ) {
        throw new Error('429')
      }
      return data
    }
    const { resultCode, respData } = query(['im', 'query-group-member', '--group-id', group])
    if (String(resultCode) !== '0' || !Array.isArray(respData)) {
      throw new Error('incomplete')
    }
    const members = new Map()
    for (const member of respData) {
      const id = key(member.memberAccount)
      if (
        !id ||
        !accountPattern.test(member.memberAccount) ||
        !member.memberType ||
        members.has(id) ||
        (member.groupId != null && String(member.groupId) !== group)
      ) {
        throw new Error('incomplete')
      }
      members.set(id, member)
    }
    const matches = []
    for (const [id, user] of candidates(members, name.trim(), query)) {
      if ([user.chineseName, user.englishName, id].some((value) => key(value) === key(name))) {
        matches.push(id)
      }
    }
    if (matches.length !== 1) {
      return { status: matches.length ? 'ambiguous' : 'missing' }
    }
    const [id] = matches
    if (id === key(self)) {
      return { status: 'self' }
    }
    const { memberAccount: account, memberType } = members.get(id)
    if (id === key(name)) {
      return { status: 'unique', account, memberType, source: 'group' }
    }
    const memory = readMemory(file)
    const previous = Object.keys(memory).find((item) => key(item) === id)
    const owner = previous ? memory[previous]?.owner : undefined
    if (previous) {
      delete memory[previous]
    }
    Object.defineProperty(memory, account, {
      value: { name: name.trim(), memberType, owner, verifiedAt: Date.now() },
      enumerable: true
    })
    mkdirSync(dir, { recursive: true })
    const temp = `${file}.${process.pid}`
    writeFileSync(temp, JSON.stringify(memory, null, 2), { mode: 0o600 })
    renameSync(temp, file)
    return { status: 'unique', account, memberType, source: 'group' }
  } catch (error) {
    if (
      /\b429\b|too many requests|限流/i.test([error.message, error.stdout, error.stderr].join(' '))
    ) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(cooldown, String(Date.now() + 12000))
      return { status: 'limited' }
    }
    return { status: 'unavailable' }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(resolveMember(process.argv.slice(2))))
}
