const assert = require('node:assert/strict')
const { realpath } = require('node:fs/promises')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const engine = require('./browser-engine.cjs')

async function run() {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ offline: true })
    page.setDefaultTimeout(20000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const open = async name => page.goto(pathToFileURL(await realpath(join(process.argv[2], name))).href)

    await open('rule110.html')
    await page.getByText('Powered off').waitFor()
    assert.equal(await page.title(), 'rule110')
    const drawn = (await page.locator('#log').textContent()).split('\n')
    assert.equal(drawn.length, 49)
    assert.equal(drawn[0], ' '.repeat(47) + '#')

    await open('echo.html')
    await page.getByText('Running').waitFor()
    await page.locator('main').click()
    await page.keyboard.type('hello')
    await page.keyboard.press('Enter')
    await page.getByText('Powered off').waitFor()
    assert.equal(await page.locator('#log').textContent(), '>HELLO\n')
    await page.getByRole('button', { name: 'Reboot' }).click()
    await page.getByText('Running').waitFor()
    await page.keyboard.type('again')
    await page.locator('#log').filter({ hasText: '>AGAIN' }).waitFor()
    assert.deepEqual(errors, [])
    console.log('A kernel page booted offline, took keys and rebooted')
  } finally {
    await browser.close()
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
