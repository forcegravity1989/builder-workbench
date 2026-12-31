import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

// Use the packaged executable on Windows. Never pass user input to a command shell.
export function welinkBinary() {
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
  return binary
}
