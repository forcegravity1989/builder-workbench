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
for (const field of filters) {
  const options = new Map()
  for (const { node, points } of rows) {
    if (field.name === 'points') {
      for (const [id, label] of points) {
        options.set(id, `${label} · ${id.split('/')[0]}`)
      }
    } else {
      const value = node.dataset[field.name]
      if (value) {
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
    node.hidden =
      !(query.includes('/') && /^m\d+\//.test(query)
        ? conditions.includes(query) || [...points.keys()].some((id) => id.toLowerCase() === query)
        : text.includes(query)) ||
      !filters.every(
        ({ name, value }) =>
          !value || (name === 'points' ? points.has(value) : node.dataset[name] === value)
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
