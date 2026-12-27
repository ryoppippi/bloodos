const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { mkdtemp, readFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')

async function roundTrip(page, command, args, binary) {
  const tmp = await mkdtemp(join(tmpdir(), 'bloodos-roundtrip-'))
  const app = join(tmp, 'hello.elf')
  const input = join(tmp, 'browser.bfs')
  const output = join(tmp, 'qemu.bfs')
  try {
    await binary.saveAs(app)
    await page.locator('#close-lab').click()
    await page.locator('#kbd').focus()
    await page.keyboard.insertText('write note browser\n')
    await page.locator('#log').getByText('Saved in RAM.', { exact: true }).waitFor()
    const snapshot = page.waitForEvent('download')
    await page.locator('#save-files').click()
    await (await snapshot).saveAs(input)

    const run = spawnSync(command, [...args, 'shell', app, '--restore', input, '--save', output], {
      input: 'cat note\rapp\recho qemu >> note\rhalt\r', encoding: 'utf8', timeout: 15000,
    })
    assert.ifError(run.error)
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stdout, /cat note\nbrowser\nblood> app\nHello from a new ELF!\n/)

    await page.locator('#lab-open').click()
    await page.locator('#preset').selectOption('http')
    await page.locator('#ram-mode').selectOption('restore')
    await page.locator('#restore-file').setInputFiles(output)
    await page.locator('#launch').click()
    const log = page.locator('#log')
    await log.getByText('{"ok":true}', { exact: true }).waitFor()
    await page.locator('#kbd').focus()
    await page.keyboard.insertText('cat note\n')
    await log.getByText('browserqemu', { exact: true }).waitFor()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function run() {
  const command = process.argv[2] || process.execPath
  const args = process.argv[2] ? [] : ['cli/main.mjs']
  const lab = spawn(command, [...args, 'lab'])
  let browser
  try {
    const [line] = await once(lab.stdout, 'data', { signal: AbortSignal.timeout(10000) })
    const url = line.toString().trim()
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
    browser = await chromium.launch({ executablePath: process.env.CHROME })
    const page = await browser.newPage({ viewport: { width: 1200, height: 880 } })
    const errors = []
    const requests = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => {
      if (/^https?:/.test(request.url())) requests.push(request.url())
    })
    await page.goto(url)
    await page.locator('#state[data-state=idle]').waitFor()
    await page.locator('#lab-open').click()
    await page.getByText('Local compiler', { exact: true }).waitFor()
    await page.locator('#preset').selectOption('hello')
    const source = page.locator('#source')
    const launch = page.locator('#launch')
    async function compile(expectedStatus) {
      const [response] = await Promise.all([
        page.waitForResponse(url + 'compile', { timeout: 55000 }),
        launch.click(),
      ])
      assert.equal(response.status(), expectedStatus)
    }
    await source.fill('pub fn app() -> u8 needs { Output } { let _ = read_byte(); 0 }')
    await compile(422)
    await page.locator('#diagnostic').getByText(/service_wiring/).waitFor()
    assert.ok(await page.locator('#studio').isVisible())
    assert.doesNotMatch(await page.locator('#log').innerText(), /read_byte/)
    await source.fill('pub fn app() -> u8 needs { Output } {\n    let _ = print("Hello from a new ELF!\\n")\n    0\n}\n')
    assert.equal(await launch.textContent(), 'Compile & run')
    await page.screenshot({ path: 'build/compiler.png' })
    await compile(200)
    await page.locator('#log').getByText('Hello from a new ELF!', { exact: true }).waitFor()
    await page.locator('#lab-open').click()
    const download = page.waitForEvent('download')
    await page.locator('#save-elf').click()
    const binary = await download
    const file = await readFile(await binary.path())
    assert.equal(file.readUInt32LE(0), 0x464c457f)
    assert.equal(file.readUInt16LE(18), 183)
    await roundTrip(page, command, args, binary)
    assert.deepEqual(requests, [url, url + 'compile', url + 'compile'])
    assert.deepEqual(errors, [])
    console.log('Local compilation, rejected effects, browser → QEMU → browser files, ELF execution and a guest HTTP request passed')
  } finally {
    if (browser) await browser.close()
    if (lab.exitCode === null && lab.signalCode === null) {
      lab.kill()
      await once(lab, 'close')
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
