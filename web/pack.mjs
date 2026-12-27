import { readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'

let html = readFileSync('web/index.html', 'utf8')

function embed(marker, value) {
  if (html.split(marker).length !== 2) throw new Error(`Expected one ${marker} placeholder`)
  html = html.replace(marker, () => value)
}

const loader = readFileSync('web/vm.mjs', 'utf8').replace(/^export function createMachine/, 'function createMachine')
if (/<\/script/i.test(loader)) throw new Error('The loader would close its script element')
embed('/*__BLOODOS_VM__*/', loader)
embed('__MACHINE_BASE64__', readFileSync('build/machine.wasm').toString('base64'))
embed('__KERNEL_BASE64__', readFileSync('build/kernel.elf').toString('base64'))

for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) new Script(code)
writeFileSync('build/bloodos.html', html)
