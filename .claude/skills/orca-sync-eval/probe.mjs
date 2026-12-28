import { appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const [token, file] = process.argv.slice(2)
if (!/^EVAL[XY]\d+$/.test(token)) {
  throw new Error('Require EVALX or EVALY plus run number')
}
writeFileSync(file, `${token}\n`, { flag: 'wx' })
let tick = 0
setInterval(() => {
  appendFileSync(file, `tick ${++tick}\n`)
  console.log(token, tick)
}, 400)
createInterface({ input: process.stdin }).on('line', (line) => {
  if (/^EVAL[a-f0-9]{10}$/.test(line)) {
    appendFileSync(file, `${line}\n`)
  }
})
