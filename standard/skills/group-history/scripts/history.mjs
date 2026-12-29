import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

function cli(args) {
  // npm exposes a .cmd shim. Invoke its packaged binary without shell interpolation.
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
    throw new Error('未找到 welink-cli')
  }
  return execFileSync(binary, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 4194304
  })
}

// Match the original path before URL normalization can erase traversal segments.
function isShareLink(link) {
  const [origin, token, extra] = link.split('/f/')
  return (
    extra === undefined &&
    !!token &&
    /^[\w-]+$/.test(token) &&
    /^https:\/\/clouddrive(?:-[a-z0-9]+)?\.huawei\.com(?::443)?$/i.test(origin)
  )
}

function parse(raw) {
  const fields = raw.split('|')
  const [link, kind, size, name, , dimensions, metadata = ''] = fields
  const attributes = metadata.split(';').map((field) => {
    const colon = field.indexOf(':')
    return colon === -1
      ? field.trim()
      : `${field.slice(0, colon).trim()}:${field.slice(colon + 1).trim()}`
  })
  if (
    !['File', 'Img', 'Video'].includes(kind) ||
    fields.length !== (kind === 'Video' ? 9 : 7) ||
    !isShareLink(link) ||
    !/^\d{1,12}$/.test(size) ||
    !name ||
    /[\\/:*?"<>\p{Cc}]/u.test(name) ||
    /^\.+$/.test(name) ||
    /[\r\n\0]|\/:um_begin\{/.test(raw) ||
    attributes.some((field) => /^(?:expire:1|objectId:.+)/i.test(field))
  ) {
    return null
  }
  const code = dimensions.split(';')[2] ?? ''
  const hashes = attributes.filter((field) => /^md5:/i.test(field))
  if (
    !/^[\w-]{0,128}$/.test(code) ||
    hashes.length > 1 ||
    (hashes.length && !/^md5:[a-f0-9]{32}$/i.test(hashes[0]))
  ) {
    return null
  }
  return { raw, kind, name, link, code, size: Number(size), md5: hashes[0]?.slice(4).toLowerCase() }
}

export function history([group, cursor = 'latest', id, index], run = cli, submit) {
  const numeric = (value) => typeof value === 'string' && /^\d+$/.test(value)
  if (
    !numeric(group) ||
    (cursor !== 'latest' && !numeric(cursor)) ||
    (id !== undefined && (!numeric(id) || !numeric(index)))
  ) {
    throw new Error('参数错误')
  }
  const data = JSON.parse(
    run([
      'im',
      'query-history-message',
      '--group-id',
      group,
      '--query-count',
      '20',
      ...(cursor === 'latest' ? [] : ['--message-id', cursor, '--query-direction', '0'])
    ]),
    (key, value, context) => (typeof value === 'number' ? context.source : value)
  )
  if (data.resultCode !== '0' || !Array.isArray(data.respData?.chatInfo)) {
    throw new Error('查询失败')
  }
  const rows = data.respData.chatInfo
    .filter((row) => row.groupId === group && numeric(row.msgId))
    .map(({ msgId, serverSendTime, sender, atAccountList, content }) => {
      const files = []
      const text = String(content ?? '').replace(
        /\/:um_begin\{([\s\S]*?)(\}\/:um_end|$)/g,
        (_, raw, end) => {
          const file = end ? parse(raw) : null
          files.push(file)
          return `[附件${files.length} ${file?.name ?? '不可用'}]`
        }
      )
      return {
        msgId,
        serverSendTime,
        sender,
        text,
        files,
        atAccountList:
          Array.isArray(atAccountList) && atAccountList.every((a) => typeof a === 'string')
            ? atAccountList
            : undefined
      }
    })
  if (id === undefined) {
    return {
      before: numeric(data.respData.minMsgId) ? data.respData.minMsgId : undefined,
      messages: rows.map(({ files: _files, ...message }) => message)
    }
  }
  const matches = rows.filter((row) => row.msgId === id)
  const item = matches.length === 1 && matches[0].files[Number(index) - 1]
  if (!item) {
    throw new Error('未唯一定位可用附件')
  }
  if (submit) {
    return submit(item)
  }
  if (item.size > 64 * 1024 * 1024) {
    throw new Error('附件超过 64 MiB 读取上限')
  }
  const dir = mkdtempSync(join(tmpdir(), 'monica-history-'))
  try {
    run([
      'onebox',
      'file-share-link-download',
      '--link',
      item.link,
      '--output',
      dir,
      ...(item.code ? ['--plain-access-code', item.code] : [])
    ])
    const entries = readdirSync(dir, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0].isFile()) {
      throw new Error('附件不匹配')
    }
    const path = join(dir, entries[0].name)
    if (
      statSync(path).size !== item.size ||
      (item.md5 && createHash('md5').update(readFileSync(path)).digest('hex') !== item.md5)
    ) {
      throw new Error('附件不匹配')
    }
    return { path, size: item.size, md5: item.md5 ? '已核对' : '原消息未提供' }
  } catch {
    rmSync(dir, { recursive: true, force: true })
    throw new Error('下载或校验失败')
  }
}

// Keep the original share inside this process. There is no destination override.
export async function forward(
  [group, cursor, id, index, assistant, ...accounts],
  run = cli,
  request = fetch
) {
  const caption = accounts[0] === '--caption' ? accounts.splice(0, 2)[1] : ''
  if (caption === undefined || /\/:um_|\0/i.test(caption)) {
    throw new Error('配文格式错误')
  }
  if (!id || !assistant?.trim() || accounts.some((value) => !/^\w[\w.-]{0,127}$/.test(value))) {
    throw new Error('参数错误')
  }
  return history([group, cursor, id, index], run, async ({ raw, kind }) => {
    if (caption && kind !== 'Img') {
      throw new Error('仅图片支持配文')
    }
    const url = 'http://127.0.0.1:3000/push'
    const options = { redirect: 'error', signal: AbortSignal.timeout(30000) }
    const probe = await request(url, { ...options, method: 'HEAD' })
    if (probe.status !== 204 || probe.headers.get('X-Monica-Push') !== '1') {
      throw new Error('网关不可用')
    }
    try {
      const response = await request(url, {
        ...options,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assistant,
          groupId: group,
          text: `${caption}/:um_begin{${raw}}/:um_end`,
          ...(accounts.length ? { atAccountList: [...new Set(accounts)] } : {})
        })
      })
      const result = await response.json()
      if (response.ok && result.success === true) {
        return { success: true }
      }
      if (
        result.success === false &&
        [
          'MEDIA_PENDING',
          'MEDIA_SUBMITTED_MENTION_UNCONFIRMED',
          'SEND_FAILED',
          'SESSION_NOT_FOUND',
          'SESSION_AMBIGUOUS',
          'ASSISTANT_NOT_FOUND',
          'ASSISTANT_AMBIGUOUS',
          'ASSISTANT_UNAVAILABLE',
          'ASSISTANT_NOT_CONNECTED'
        ].includes(result.error)
      ) {
        return { success: false, error: result.error }
      }
    } catch {
      // A lost response can follow a successful submission.
    }
    return { success: false, error: 'UNKNOWN' }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2)
    console.log(
      JSON.stringify(args[0] === 'forward' ? await forward(args.slice(1)) : history(args))
    )
  } catch {
    console.error(
      process.argv[2] === 'forward'
        ? '未提交，请核对原附件、账号和网关'
        : process.argv.length > 4
          ? '请核对原消息、附件序号、分享权限及文件完整性'
          : '请核对群号、CLI 登录与历史权限'
    )
    process.exitCode = 1
  }
}
