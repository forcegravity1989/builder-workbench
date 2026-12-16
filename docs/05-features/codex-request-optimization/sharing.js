function resetSharing() {
  get('sharingSources').replaceChildren(
    ...['额度', '出口'].map((title) => {
      const section = document.createElement('div')
      section.className = 'sharing-source'
      const tip =
        title === '额度'
          ? '借用额度时，仍按你在「出口」一行的选择发送请求。如果使用代理，建议两台设备使用同一个代理，便于保持出口一致。'
          : 'Codex 请求使用所选设备的网络，「本机」指当前电脑。仅借用出口时，发往 localhost 等回环地址的请求仍交给当前电脑上的自定义 Codex 服务。'
      section.innerHTML = `
      <div><strong>${title} · <span>本机</span></strong>
        <button type="button" class="diag-action" data-local hidden>切回本机</button>
        <button type="button" class="diag-action" data-form="issue">签发链接</button>
        <button type="button" class="diag-action" data-form="use">使用链接</button>
      </div><p class="desc">${tip}</p><form hidden>
      <label>设备名称<input name="device" required></label>
      <label data-budget>额度上限（USD）<input name="budget" type="number" min="1" step="0.01" value="1"></label>
      <label data-link>共享链接<input name="link" type="password"></label>
      <button class="diag-action" type="submit"></button></form>
      <p class="desc" role="status"></p><div data-records></div>`
      const source = section.querySelector('strong span')
      const local = section.querySelector('[data-local]')
      const form = section.querySelector('form')
      const link = form.elements.namedItem('link')
      const budget = form.querySelector('[data-budget]')
      const status = section.querySelector('[role=status]')
      let active
      function select(record) {
        if (active) {
          active.availability.textContent = '未确认'
        }
        active = record
        if (active) {
          active.availability.textContent = '可用'
        }
        source.textContent = record?.label ?? '本机'
        local.hidden = !record
      }
      local.onclick = () => select(undefined)
      for (const button of section.querySelectorAll('[data-form]')) {
        button.onclick = () => {
          form.hidden = !form.hidden && form.dataset.mode === button.dataset.form
          form.dataset.mode = button.dataset.form
          link.required = form.dataset.mode === 'use'
          link.parentElement.hidden = !link.required
          budget.hidden = link.required || title !== '额度'
          form.querySelector('button').textContent = link.required ? '启用' : '签发并复制'
          status.textContent = ''
        }
      }
      form.onsubmit = (event) => {
        event.preventDefault()
        const label = form.elements.namedItem('device').value.trim()
        if (!label) {
          return
        }
        const availability = document.createElement('span')
        const record = { label, availability }
        const row = document.createElement('div')
        row.className = 'sharing-record'
        const name = document.createElement('span')
        const incoming = form.dataset.mode === 'use'
        const usage =
          !incoming && title === '额度'
            ? ` · 估算用量 $0 / $${form.elements.namedItem('budget').value} USD`
            : ''
        availability.textContent = '可用'
        name.append(`${label} · ${incoming ? '借入' : '借出'} · `, availability, usage)
        const action = document.createElement('button')
        action.className = 'diag-action'
        action.textContent = incoming ? '启用' : '复制链接'
        action.onclick = () => {
          if (incoming) {
            select(record)
          } else {
            status.textContent = '样例链接已复制。'
          }
        }
        const remove = document.createElement('button')
        remove.className = 'diag-action'
        remove.textContent = incoming ? '移除' : '撤销'
        remove.onclick = () => {
          if (record === active) {
            select(undefined)
          }
          row.remove()
        }
        row.append(name, action, remove)
        section.querySelector('[data-records]').append(row)
        if (incoming) {
          select(record)
        } else {
          status.textContent = '样例链接已复制。'
        }
        form.hidden = true
        form.reset()
      }
      return section
    })
  )
}
resetSharing()
