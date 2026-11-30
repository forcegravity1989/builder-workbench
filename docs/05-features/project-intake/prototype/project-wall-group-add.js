;(() => {
  const W = window.WallProto
  const { esc, icon, state } = W

  W.renderGroupMenu = (group) => {
    const id = esc(group.id)
    return `<span class="group-action-anchor"><button type="button" class="icon-btn" id="group-trigger-${id}" popovertarget="group-actions-${id}" aria-label="${esc(group.name)} 的组操作">${icon('more')}</button><span class="group-action-tooltip" aria-hidden="true">组操作</span></span>
      <div id="group-actions-${id}" class="member-popover repo-action-popover group-actions" popover="auto" aria-label="组操作" data-project-group="${id}"></div>`
  }

  W.resetGroupMenu = (panel) => {
    const id = esc(panel.dataset.projectGroup)
    W.$('group-admission-note').hidden = true
    panel.setAttribute('aria-label', '组操作')
    panel.innerHTML = `${state.viewer === 'self' ? `<button type="button" data-action="add-group-repo" data-id="${id}">${icon('plus')}添加代码仓库到此组</button>` : ''}
      <span>重命名组</span><span>删除组</span>`
  }

  const showGroupResult = (group, name) => {
    W.renderWall()
    const members = W.$(`members-${group.id}`)
    const trigger = document.querySelector(`[popovertarget="${members.id}"]`)
    trigger.focus({ preventScroll: true })
    members.showPopover({ source: trigger })
    W.positionCardPopover(members, trigger)
    W.toast(`已将 ${name} 加入 ${group.name}`)
  }

  W.openGroupRepositoryPicker = (id) => {
    const group = W.project(id)
    const host = group.hosts[0]
    const candidates = state.projects.flatMap((project) => {
      if (
        project === group ||
        project.kind !== 'git' ||
        project.hosts.length !== 1 ||
        project.hosts[0] !== host
      ) {
        return []
      }
      return W.repoSlots(project).map((repo) => ({ project, repo }))
    })
    const panel = W.$(`group-actions-${id}`)
    const trigger = W.$(`group-trigger-${id}`)
    const addRepository = ({ project, repo }) => {
      group.repos.push({ ...repo, host })
      if (project.group) {
        project.repos = project.repos.filter((entry) => entry !== repo)
      }
      if (!project.group || !project.repos.length) {
        state.projects = state.projects.filter((entry) => entry !== project)
      }
      panel.hidePopover()
      showGroupResult(group, repo.name)
    }
    panel.setAttribute('aria-label', `添加代码仓库到 ${group.name}`)
    panel.innerHTML = `
      <p class="group-picker-context">${esc(group.name)} · ${esc(W.hosts[host].name)}</p>
      <div class="group-repo-picker" aria-label="已纳入的代码仓库">${
        candidates.length
          ? candidates
              .map(
                (
                  { project, repo },
                  index
                ) => `<button type="button" class="btn btn-ghost" data-group-candidate="${index}">
            ${icon('git')}<span>${esc(repo.name)}${project.group ? `<small>当前在 ${esc(project.name)}</small>` : ''}</span></button>`
              )
              .join('')
          : '<p>此主机暂无可加入的已纳入仓库。</p>'
      }</div>
      <button type="button" class="group-add-project">${icon('plus')}添加项目…</button>`
    const choices = panel.querySelectorAll('[data-group-candidate]')
    choices.forEach((button, index) => {
      button.onclick = () => {
        const choice = candidates[index]
        if (!choice.project.group) {
          addRepository(choice)
          return
        }
        panel.innerHTML = `
          <p class="group-picker-context">将「${esc(choice.repo.name)}」从「${esc(choice.project.name)}」移到「${esc(group.name)}」？</p>
          <button type="button" data-confirm-move>移入 ${esc(group.name)}</button>
          <button type="button" data-cancel-move>取消</button>`
        const confirm = panel.querySelector('[data-confirm-move]')
        confirm.onclick = () => addRepository(choice)
        panel.querySelector('[data-cancel-move]').onclick = () => {
          W.openGroupRepositoryPicker(id)
          panel.querySelector(`[data-group-candidate="${index}"]`)?.focus()
        }
        W.positionCardPopover(panel, trigger)
        confirm.focus()
      }
    })
    const addProject = panel.querySelector('.group-add-project')
    addProject.onclick = () => {
      panel.hidePopover()
      const note = W.$('group-admission-note')
      note.textContent = `原型注释：复用 Monica 的「添加项目」弹窗。添加后加入 ${group.name}（${
        W.hosts[host].name
      }）。`
      note.hidden = false
      note.focus({ preventScroll: true })
    }
    W.positionCardPopover(panel, trigger)
    const firstAction = choices[0] || addProject
    firstAction.focus()
  }
})()
