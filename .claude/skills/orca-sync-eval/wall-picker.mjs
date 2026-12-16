import path from 'node:path'
export function wallPicker(page, rootFor, getState, options) {
  const localPick = async (name, expectedStayOnWall) => {
    await page.waitForFunction(
      () => window.__store.getState().activeModal === 'add-repo',
      null,
      options
    )
    const before = await page.evaluate(
      ({ root, expectedStayOnWall }) => {
        const s = window.__store.getState()
        const modal = s.modalData
        const stayOnProjectWall = modal.stayOnProjectWall === true
        if (expectedStayOnWall !== undefined && stayOnProjectWall !== expectedStayOnWall) {
          return { stayOnProjectWall, injected: false }
        }
        window.__store.setState({
          modalData: {
            ...modal,
            entryRequest: {
              id: Date.now(),
              kind: 'picked-local-paths',
              hostId: 'local',
              paths: [root]
            }
          }
        })
        return {
          stayOnProjectWall,
          injected: true,
          groupTarget: modal.repoGroupTarget?.label ?? null,
          groupHost: modal.repoGroupTarget?.hostId ?? null
        }
      },
      { root: rootFor(name), expectedStayOnWall }
    )
    return before
  }
  const waitRegistered = async (name) => {
    const root = rootFor(name)
    await page.waitForFunction(
      (root) =>
        window.__store
          .getState()
          .repos.some(
            (row) =>
              row.path.replaceAll('\\', '/').toLowerCase() ===
              root.replaceAll('\\', '/').toLowerCase()
          ),
      root,
      options
    )
    return (await getState()).repos.find(
      (row) => path.resolve(row.path).toLowerCase() === path.resolve(root).toLowerCase()
    )
  }
  return { localPick, waitRegistered }
}
