const playwright = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const name = process.argv[3] ?? 'chromium'

if (!['chromium', 'firefox', 'webkit'].includes(name)) throw new Error('Unknown browser engine')

exports.launch = () => playwright[name].launch(name === 'chromium' ? { executablePath: process.env.CHROME } : {})
exports.phone = { hasTouch: true, isMobile: name !== 'firefox' }
