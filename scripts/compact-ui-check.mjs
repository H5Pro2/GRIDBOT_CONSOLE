import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdtemp } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const screenshots = await mkdtemp(join(tmpdir(), 'gridbot-compact-ui-'))
const server = createServer(async (req, res) => {
  try {
    const path = req.url === '/' ? '/index.html' : new URL(req.url, 'http://localhost').pathname
    const file = await readFile(join(process.cwd(), 'dist', path))
    res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[extname(path)] || 'application/octet-stream')
    res.end(file)
  } catch { res.writeHead(404); res.end() }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  for (const viewport of [{ width: 1439, height: 784 }, { width: 943, height: 706 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/api/**', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }))
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.locator('.bot-tile').first().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal page overflow')
    if (viewport.width === 1439) {
      assert.equal(Math.round((await page.locator('.setup-panel').boundingBox()).width), 196)
      assert.equal(Math.round((await page.locator('.icon-button').first().boundingBox()).height), 32)
    }
    await page.screenshot({ path: join(screenshots, `layout-${viewport.width}.png`), fullPage: true })
    await page.locator('.chart-setup-button').click()
    const drawer = page.locator('.chart-setup-drawer')
    await drawer.waitFor()
    const bounds = await drawer.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1)
    await drawer.locator('summary').first().click()
    assert.ok(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth), 'Picker overflow')
    await page.screenshot({ path: join(screenshots, `colors-${viewport.width}.png`), fullPage: true })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(`Compact UI checks passed. Screenshots: ${screenshots}`)
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
