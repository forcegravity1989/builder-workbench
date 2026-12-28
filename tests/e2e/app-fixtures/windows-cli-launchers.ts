import { execFileSync } from 'node:child_process'
import { copyFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export function writeWindowsCliLaunchers(bin: string, commands: readonly string[]) {
  // Native Git/gh spawning resolves .exe, while preflight also accepts .cmd.
  const source = path.join(bin, 'launcher.cs')
  writeFileSync(
    source,
    String.raw`using System;
using System.Diagnostics;
using System.IO;
using System.Text;
class Launcher {
  static string Quote(string value) {
    var result = new StringBuilder("\"");
    int slashes = 0;
    foreach (char character in value) {
      if (character == '\\') { slashes++; continue; }
      result.Append('\\', character == '"' ? slashes * 2 + 1 : slashes);
      result.Append(character);
      slashes = 0;
    }
    return result.Append('\\', slashes * 2).Append('"').ToString();
  }
  static int Main(string[] args) {
    string executable = System.Reflection.Assembly.GetExecutingAssembly().Location;
    string script = Path.Combine(Path.GetDirectoryName(executable), Path.GetFileNameWithoutExtension(executable) + "-fixture.cjs");
    var arguments = new StringBuilder(Quote(script));
    foreach (string argument in args) arguments.Append(" ").Append(Quote(argument));
    var process = Process.Start(new ProcessStartInfo(${JSON.stringify(process.execPath)}, arguments.ToString()) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true });
    var stdout = process.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
    var stderr = process.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
    Console.OpenStandardInput().CopyToAsync(process.StandardInput.BaseStream).ContinueWith(task => process.StandardInput.Close());
    process.WaitForExit();
    stdout.Wait();
    stderr.Wait();
    return process.ExitCode;
  }
}`
  )
  const launcher = path.join(bin, 'fixture-launcher.exe')
  execFileSync(
    path.join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo', '/target:exe', `/out:${launcher}`, source],
    { stdio: 'pipe' }
  )
  for (const command of commands) {
    copyFileSync(launcher, path.join(bin, `${command}.exe`))
  }
}
