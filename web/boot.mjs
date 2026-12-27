import { readFileSync } from 'node:fs'
import { createFrontend } from './frontend.mjs'

const wasm = readFileSync(new URL('../build/frontend.wasm', import.meta.url))
export const { serviceMask, bootRecord, serialReader, witnessKeys, witnessResult } = createFrontend(new WebAssembly.Module(wasm))
export { demoCommands } from './frontend.mjs'
