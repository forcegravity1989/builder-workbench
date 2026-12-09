const { existsSync } = require('node:fs')
const { join } = require('node:path')

// The settings row calls this exact path. A Windows Workbench package without it
// installs, then reports the component as missing.
function packagedCodexOptimizerPath(resourcesDir) {
  return join(
    resourcesDir,
    'workbench',
    'codex-request-optimizer',
    'bin',
    'monica-codex-optimizer.exe'
  )
}

function assertPackagedCodexOptimizerExists(resourcesDir) {
  const executable = packagedCodexOptimizerPath(resourcesDir)
  if (!existsSync(executable)) {
    throw new Error(
      `[assert-packaged-codex-optimizer] missing ${executable}. ` +
        'Build it with python resources/workbench/codex-request-optimizer/build.py before electron-builder. ' +
        'The helper is not inside app.asar.'
    )
  }
  return executable
}

module.exports = {
  assertPackagedCodexOptimizerExists,
  packagedCodexOptimizerPath
}
