import { homedir } from 'node:os'
import { join } from 'node:path'
import { getDefaultCreateProjectParent } from '../../../src/main/runtime/repositories/default-create-project-parent'

const home = homedir()
const candidate = (workspaceDir: string, installDir: string) =>
  getDefaultCreateProjectParent({ workspaceDir }, { installDir, windowsDriveReady: false })

const proposed = join(home, 'team', 'projects')
const workspace = join(home, 'team', 'workspaces')
process.stdout.write(
  JSON.stringify({
    home,
    control: candidate(workspace, join(home, 'app')),
    relative: candidate('relative', join(home, 'app')),
    conflict: candidate(workspace, proposed),
    documents: candidate('relative', join(home, 'MonicaSpace')),
    empty: candidate('relative', home)
  })
)
