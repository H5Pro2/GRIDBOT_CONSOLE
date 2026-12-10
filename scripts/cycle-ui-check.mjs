import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
// Every API is intercepted. This test never contacts an exchange or writes runtime files.
const server = createServer(async (req, res) => {
  try {
    const path = req.url === '/' ? '/index.html' : new URL(req.url, 'http://localhost').pathname
    const file = await readFile(join(process.cwd(), 'dist', path))
    res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[extname(path)] || 'application/octet-stream')
    res.end(file)
  } catch { res.writeHead(404); res.end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  let store = { language: 'de', activeBotId: 'test', exchanges: [], bots: [{
    id: 'test', name: 'Cycle test', exchangeId: 'phemex', symbol: 'SOLUSDT',
    baseAsset: 'SOL', quoteAsset: 'USDT', lower: 80, upper: 110, grids: 40,
    orderSize: 0.1, pollIntervalSeconds: 3, running: false, created: true,
  }] }
  store.bots.push({ ...store.bots[0], id: 'second', name: 'Second bot' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let snapshots = 0, monitors = 0, secretWrites = 0, holdSnapshot = false, releaseSnapshot
  let holdMonitor = false, releaseMonitor
  let reconciles = 0
  let resetReply = 'html'
  let trading = { botId: 'test', mode: 'live', revision: 'isolated-test-session' }
  let secondMode = { botId: 'second', mode: 'demo', revision: 'second-demo' }
  const monitoredBots = []
  let modeChanges = 0
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    let data = {}
    if (path === '/api/trading-mode') {
      const botId = route.request().method() === 'POST' ? route.request().postDataJSON().botId : new URL(route.request().url()).searchParams.get('botId')
      if (route.request().method() === 'POST') {
        modeChanges++
        const next = { botId, mode: route.request().postDataJSON().mode, revision: `test-${modeChanges}` }
        if (botId === 'second') secondMode = next
        else trading = next
      }
      data = botId === 'second' ? secondMode : trading
    }
    else if (path === '/api/store') {
      if (route.request().method() === 'POST') store = route.request().postDataJSON()
      else data = store
    } else if (path === '/api/phemex/secrets/status') {
      data = { hasKey: true, hasSecret: true, hasPassphrase: false }
    } else if (path === '/api/phemex/secrets') secretWrites++
    else if (path === '/api/phemex/snapshot') {
      snapshots++
      if (holdSnapshot) await new Promise(resolve => { releaseSnapshot = resolve })
      data = { candles: [{ time: 1700000000, open: 100, high: 102, low: 99, close: 101 }], balances: { base: 0.1, quote: 20 } }
    } else if (path === '/api/phemex/create-grid') {
      assert.equal(route.request().postDataJSON().mode, 'demo')
      data = { ...trading, openOrders: [{ orderId: 'demo-example', side: 'buy', price: 99, baseSize: 0.1 }],
        balances: { base: 0, quote: 10 }, message: 'DEMO', buyOrders: 1, sellOrders: 0 }
    } else if (path === '/api/phemex/monitor') {
      monitors++
      monitoredBots.push(route.request().postDataJSON().botId)
      if (holdMonitor) await new Promise(resolve => { releaseMonitor = resolve })
      data = { ...(route.request().postDataJSON().botId === 'second' ? secondMode : trading), openOrders: [], balances: { base: 0.1, quote: 20 } }
    } else if (path === '/api/phemex/reset-state') {
      reconciles++
      if (resetReply === 'html') return route.fulfill({ contentType: 'text/html', body: '<html>Old backend</html>' })
      if (resetReply === 'empty') return route.fulfill({ contentType: 'application/json', body: '{}' })
      data = { openOrders: [], balances: { base: 0.1, quote: 20 }, message: 'Zustand zurückgesetzt' }
    } else throw new Error(`Unexpected API request: ${path}`)
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) })
  })
  const waitUntil = async predicate => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return
      await page.waitForTimeout(50)
    }
    assert.fail('Timed out waiting for request')
  }
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await waitUntil(() => snapshots === 1)
  await page.waitForTimeout(200)
  assert.equal(monitors, 0, 'Stopped bot must not trade')
  assert.equal(store.bots[0].nextRunAt, undefined, 'Chart fetch must not schedule trading')
  await page.locator('button[title="Setup"]').click()
  await page.locator('.save-secret').click()
  await page.getByText('API-Key und Secret sind bereits gespeichert. Keine Änderung erforderlich.', { exact: true }).waitFor()
  assert.equal(secretWrites, 0)
  await page.locator('.setup-drawer .icon-button').click()
  const canvas = page.locator('.chart-canvas')
  await canvas.click({ button: 'right', position: { x: 100, y: 240 } })
  await page.getByRole('button', { name: 'Als Grid unten setzen', exact: true }).click()
  await waitUntil(() => store.bots[0].lower !== 80)
  const lower = store.bots[0].lower
  assert.ok(lower > 0 && lower < store.bots[0].upper)
  await canvas.click({ button: 'right', position: { x: 100, y: 100 } })
  await page.getByRole('button', { name: 'Als Grid oben setzen', exact: true }).click()
  await waitUntil(() => store.bots[0].upper !== 110)
  assert.ok(store.bots[0].upper > lower)
  assert.equal(monitors, 0, 'Selecting boundaries must never trade')
  await canvas.click({ button: 'right', position: { x: 100, y: 150 } })
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.chart-context-menu').count(), 0)
  await page.locator('.mechanics-toggle').click()
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Zustand zurücksetzen', exact: true }).click()
  assert.equal(reconciles, 0)
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Zustand zurücksetzen', exact: true }).click()
  await page.getByText('Ungültige Serverantwort. Bitte die Anwendung über die Startoberfläche neu starten und die Seite neu laden.', { exact: true }).waitFor()
  assert.deepEqual(errors, [], 'HTML response must not crash the app')
  resetReply = 'empty'
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Zustand zurücksetzen', exact: true }).click()
  await page.getByText('Zurücksetzen nicht bestätigt: unvollständige Serverantwort. Der bisherige Zustand bleibt erhalten.', { exact: true }).waitFor()
  assert.deepEqual(errors, [], 'Missing fields must not crash state updaters')
  resetReply = 'valid'
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Zustand zurücksetzen', exact: true }).click()
  await page.getByText('Zustand zurückgesetzt', { exact: true }).waitFor()
  assert.equal(reconciles, 3)
  assert.equal(monitors, 0, 'Reconciliation must use the read-only path')
  holdSnapshot = true
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await waitUntil(() => releaseSnapshot)
  await page.getByRole('button', { name: 'Stopp', exact: true }).click()
  holdSnapshot = false
  releaseSnapshot()
  await page.waitForTimeout(300)
  assert.equal(monitors, 0, 'Stop during snapshot must prevent the later monitor call')
  holdMonitor = true
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await waitUntil(() => monitors === 1)
  const count = snapshots
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await page.waitForTimeout(4200)
  assert.equal(monitors, 1, 'Slow monitor must not overlap another cycle')
  assert.equal(snapshots, count, 'Repeated Start and elapsed timer must not enqueue cycles')
  await page.getByRole('button', { name: 'Stopp', exact: true }).click()
  holdMonitor = false
  releaseMonitor()
  await page.waitForTimeout(300)
  await page.locator('.form-grid select').selectOption('binance')
  await page.waitForTimeout(200)
  assert.deepEqual(errors, [], 'Unsupported exchange must not throw an unhandled error')
  await page.locator('.form-grid select').selectOption('phemex')
  if (await page.locator('.mechanics-toggle').getAttribute('aria-expanded') === 'false') await page.locator('.mechanics-toggle').click()
  await page.getByRole('button', { name: 'Demo', exact: true }).click()
  await page.getByText('DEMO · Simulation', { exact: true }).waitFor()
  if (await page.locator('.mechanics-toggle').getAttribute('aria-expanded') === 'false') await page.locator('.mechanics-toggle').click()
  const realOrdersBefore = structuredClone(store.bots[0].orders)
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click()
  await page.waitForTimeout(300)
  assert.deepEqual(store.bots[0].orders, realOrdersBefore, 'Demo must never overwrite real order storage')
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Live', exact: true }).click()
  assert.equal(modeChanges, 1, 'Canceled confirmation must not arm')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Live', exact: true }).click()
  await page.getByText('LIVE · Echtgeld', { exact: true }).waitFor()
  await page.waitForTimeout(300)
  assert.equal(store.bots[0].running, false, 'Arming must not start trading automatically')
  assert.equal(monitors, 1)
  assert.deepEqual(errors, [])
  await page.getByText('Second bot', { exact: true }).click()
  if (await page.locator('.mechanics-toggle').getAttribute('aria-expanded') === 'false') await page.locator('.mechanics-toggle').click()
  await page.getByText('DEMO · Simulation', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await waitUntil(() => monitoredBots.includes('second'))
  await page.getByText('Cycle test', { exact: true }).click()
  if (await page.locator('.mechanics-toggle').getAttribute('aria-expanded') === 'false') await page.locator('.mechanics-toggle').click()
  await page.getByText('LIVE · Echtgeld', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Demo', exact: true }).click()
  const before = monitoredBots.filter(id => id === 'second').length
  await waitUntil(() => monitoredBots.filter(id => id === 'second').length > before)
  assert.equal(store.bots.find(bot => bot.id === 'second').running, true, 'Other bot keeps running in background after mode change')
  assert.deepEqual(errors, [])
  console.log('Cycle UI checks passed: stopped chart, saved credentials, stop race, single-flight, unsupported exchange.')
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
