import { readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'

let html = readFileSync('web/index.html', 'utf8')

function embed(marker, value) {
  if (html.split(marker).length !== 2) throw new Error(`Expected one ${marker} placeholder`)
  html = html.replace(marker, () => value)
}

const notices = ['LICENSE', 'web/THIRD_PARTY_NOTICES.txt'].map(file => readFileSync(file, 'utf8')).join('\n')
if (notices.includes('--')) throw new Error('Invalid comment in licence notices')
embed('<!--__NOTICES__-->', '<!--\n' + notices + '-->')

const loader = readFileSync('web/vm.mjs', 'utf8').replace(/^export function /gm, 'function ')
if (/<\/script/i.test(loader)) throw new Error('The loader would close its script element')
embed('/*__BLOODOS_VM__*/', loader)
const boot = readFileSync('web/frontend.mjs', 'utf8').replace(/^export function /gm, 'function ')
const lab = readFileSync('web/lab.js', 'utf8')
if (/<\/script/i.test(boot + lab)) throw new Error('Script source would close its element')
const examples = {}
for (const name of ['mandelbrot', 'hello', 'upper', 'http']) {
  examples[name] = {
    source: readFileSync('examples/' + name + '.blood', 'utf8'),
    elf: readFileSync('build/' + name + '.elf').toString('base64'),
  }
}
embed('/*__BLOODOS_BOOT__*/', boot)
embed('/*__BLOODOS_LAB__*/', lab)
embed('__BLOODOS_EXAMPLES__', JSON.stringify(examples).replaceAll('<', '\\u003c'))
embed('__FRONTEND_BASE64__', readFileSync('build/frontend.wasm').toString('base64'))
embed('__MACHINE_BASE64__', readFileSync('build/machine.wasm').toString('base64'))
embed('__KERNEL_BASE64__', readFileSync('build/kernel.elf').toString('base64'))

embed('/*__BLOODOS_LAB_STYLE__*/', readFileSync('web/lab.css', 'utf8'))

for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) new Script(code)
writeFileSync('build/bloodos.html', html)
