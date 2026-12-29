const form = document.querySelector('form')
const search = form.querySelector('input')
const filters = [...form.querySelectorAll('select')]
const rows = [...document.querySelectorAll('article')].map((node) => ({
  node,
  text: [...node.querySelectorAll('.case > summary,.lead,footer,section,.basis [data-condition]')]
    .map((el) => el.textContent)
    .join(' ')
    .toLowerCase(),
  conditions: [...node.querySelectorAll('[data-condition]')].map((el) =>
    el.dataset.condition.toLowerCase()
  ),
  points: new Map(JSON.parse(node.dataset.points))
}))
function values(node, name) {
  const raw = node.dataset[name] ?? ''
  if (name === 'module') {
    return raw.split('　').filter(Boolean)
  }
  if (name === 'type') {
    return raw.split(/[　、]/).filter(Boolean)
  }
  return raw ? [raw] : []
}
for (const field of filters) {
  const options = new Map()
  for (const { node, points } of rows) {
    if (field.name === 'points') {
      for (const [id, label] of points) {
        options.set(id, `${label} · ${id.split('/')[0]}`)
      }
    } else {
      for (const value of values(node, field.name)) {
        options.set(value, value)
      }
    }
  }
  field.hidden =
    !options.size ||
    (field.name !== 'state' &&
      options.size === 1 &&
      rows.every(({ node, points }) =>
        field.name === 'points' ? points.size : node.dataset[field.name]
      ))
  for (const [value, label] of options) {
    field.add(new Option(label, value))
  }
}
function filter() {
  const query = search.value.trim().toLowerCase()
  let count = 0
  for (const { node, text, points, conditions } of rows) {
    const keys = [...points.keys()].map((id) => id.toLowerCase())
    const match = /^m\d+$/.test(query)
      ? keys.some((key) => key.split('/')[0] === query)
      : /^m\d+\//.test(query)
        ? conditions.includes(query) || keys.includes(query)
        : text.includes(query)
    node.hidden =
      !match ||
      !filters.every(
        ({ name, value }) =>
          !value || (name === 'points' ? points.has(value) : values(node, name).includes(value))
      )
    if (!node.hidden) {
      count++
    }
  }
  form.querySelector('output').textContent = count ? `${count} 条` : '无匹配用例'
}
form.addEventListener('submit', (event) => event.preventDefault())
form.addEventListener('input', filter)
form.querySelector('button').addEventListener('click', () => {
  form.reset()
  filter()
})
filter()
form.hidden = false
function openLinkedCase() {
  const article = document.getElementById(location.hash.slice(1))
  if (article?.matches('article[id^="case-"]')) {
    if (article.hidden) {
      form.reset()
      filter()
    }
    article.querySelector('details.case').open = true
    article.scrollIntoView()
  }
}
window.addEventListener('hashchange', openLinkedCase)
openLinkedCase()
