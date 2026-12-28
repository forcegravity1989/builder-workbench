import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

function cli(args) {
  return execFileSync(process.platform === 'win32' ? 'welink-cli.exe' : 'welink-cli', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 4194304
  })
}

function parse(raw) {
  const fields = raw.split('|')
  const [link, kind, size, name, , dimensions, metadata] = fields
  if (
    !['File', 'Img', 'Video'].includes(kind) ||
    fields.length !== (kind === 'Video' ? 9 : 7) ||
    !/^https:\/\/clouddrive(?:-[a-z0-9]+)?\.huawei\.com\/f\/[\w-]+$/.test(link) ||
    !/^\d{1,12}$/.test(size) ||
    Number(size) > 67108864 ||
    !name ||
    /[\\/:*?"<>\p{Cc}]/u.test(name) ||
    /^\.+$/.test(name) ||
    /(?:^|;)(?:expire:1|objectId:[^;]+)/.test(metadata)
  ) {
    return null
  }
  const code = dimensions.split(';')[2] ?? ''
  const hashes = metadata.split(';').filter((field) => /^md5:/i.test(field))
  if (
    !/^[\w-]{0,128}$/.test(code) ||
    hashes.length > 1 ||
    (hashes.length && !/^md5:[a-f0-9]{32}$/i.test(hashes[0]))
  ) {
    return null
  }
  return { name, link, code, size: Number(size), md5: hashes[0]?.slice(4).toLowerCase() }
}

export function history([group, cursor = 'latest', id, index], run = cli) {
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
    .map(({ msgId, serverSendTime, sender, content }) => {
      const files = []
      const text = String(content ?? '').replace(
        /\/:um_begin\{([\s\S]*?)(\}\/:um_end|$)/g,
        (_, raw, end) => {
          const file = end ? parse(raw) : null
          files.push(file)
          return `[附件${files.length} ${file?.name ?? '不可用'}]`
        }
      )
      return { msgId, serverSendTime, sender, text, files }
    })
  if (id === undefined) {
    return {
      before: numeric(data.respData.minMsgId) ? data.respData.minMsgId : undefined,
      messages: rows.map(({ msgId, serverSendTime, sender, text }) => ({
        msgId,
        serverSendTime,
        sender,
        text
      }))
    }
  }
  const matches = rows.filter((row) => row.msgId === id)
  const item = matches.length === 1 && matches[0].files[Number(index) - 1]
  if (!item) {
    throw new Error('未唯一定位可用附件')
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(history(process.argv.slice(2))))
  } catch {
    console.error(
      process.argv.length > 4
        ? '请核对原消息、附件序号、分享权限及文件完整性'
        : '请核对群号、CLI 登录与历史权限'
    )
    process.exitCode = 1
  }
}
