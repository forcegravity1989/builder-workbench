import { join } from 'node:path'

export class ProjectDenied extends Error {
  constructor(message = '项目操作被拒绝') {
    super(message)
  }
}

// Pass values as data. No user-controlled expression is evaluated by PowerShell.
export function fileCommand(system: string, p: Record<string, unknown>): string {
  const path = p.path ?? ''
  const query = p.query ?? ''
  if (
    typeof path !== 'string' ||
    path.length > 512 ||
    typeof query !== 'string' ||
    query.length > 256 ||
    (path &&
      path
        .split(/[\\/]/)
        .some(
          (part) =>
            !part ||
            /[. ]$|[:*?"<>|]/.test(part) ||
            Array.from(part).some((c) => c.charCodeAt(0) < 32)
        ))
  ) {
    throw new ProjectDenied()
  }
  const operation =
    p.action === 'browse'
      ? 'Get-ChildItem -LiteralPath $path -Force | Select-Object -First 500 | ForEach-Object { if(!($_.Attributes -band 1024)){ if($_.PSIsContainer){$_.Name + "/"}else{$_.Name} } }'
      : p.action === 'read' && path
        ? 'if((Get-Item -LiteralPath $path -Force).Length -gt 200000){exit 2}; Get-Content -LiteralPath $path -Encoding UTF8 -Raw'
        : p.action === 'search' && query
          ? 'Get-ChildItem -LiteralPath $path -File -Recurse -ErrorAction SilentlyContinue | Where-Object { !($_.Attributes -band 1024) -and $_.Length -lt 1048576 } | Select-String -SimpleMatch -Pattern $data.query -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 100 | ForEach-Object { $_.Path.Substring($base.Length+1) + ":" + $_.LineNumber + " " + $_.Line }'
          : ''
  if (!operation) {
    throw new ProjectDenied()
  }
  const encoded = Buffer.from(JSON.stringify({ path, query })).toString('base64')
  const script = [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    `$data=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${
      encoded
    }')) | ConvertFrom-Json`,
    '$base=(Get-Location).Path',
    '$path=$base',
    "if($data.path){foreach($part in ($data.path -split '[\\\\/]')){$path=Join-Path $path $part; if((Get-Item -LiteralPath $path -Force).Attributes -band 1024){exit 2}}}",
    operation
  ].join('\n')
  return `"${join(
    system,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )}" -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString(
    'base64'
  )}`
}
