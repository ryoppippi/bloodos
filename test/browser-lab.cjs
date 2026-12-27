const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { readFile } = require('node:fs/promises')
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')

async function run() {
  const launcher = process.argv[2]
  const lab = launcher ? spawn(launcher, ['lab']) : spawn(process.execPath, ['cli/main.mjs', 'lab'])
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
    await source.fill('pub fn app() -> u8 needs { Output } { let _ = read_byte(); 0 }')
    await launch.click()
    await page.locator('#diagnostic').getByText(/service_wiring/).waitFor()
    assert.ok(await page.locator('#studio').isVisible())
    assert.doesNotMatch(await page.locator('#log').innerText(), /read_byte/)
    await source.fill('pub fn app() -> u8 needs { Output } {\n    let _ = print("Hello from a new ELF!\\n")\n    0\n}\n')
    assert.equal(await launch.textContent(), 'Compile & run')
    await page.screenshot({ path: 'build/compiler.png' })
    await launch.click()
    await page.locator('#log').getByText('Hello from a new ELF!', { exact: true }).waitFor({ timeout: 55000 })
    await page.locator('#lab-open').click()
    const download = page.waitForEvent('download')
    await page.locator('#save-elf').click()
    const file = await readFile(await (await download).path())
    assert.equal(file.readUInt32LE(0), 0x464c457f)
    assert.equal(file.readUInt16LE(18), 183)
    await page.locator('#preset').selectOption('http')
    await launch.click()
    await page.locator('#log').getByText('{"ok":true}', { exact: true }).waitFor()
    assert.deepEqual(requests, [url, url + 'compile', url + 'compile'])
    assert.deepEqual(errors, [])
    console.log('Local compilation, rejected effects, ELF download and a guest HTTP request passed')
  } finally {
    if (browser) await browser.close()
    if (lab.exitCode === null && lab.signalCode === null) {
      lab.kill()
      await once(lab, 'close')
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
