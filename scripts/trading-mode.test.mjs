import test from 'node:test'
import assert from 'node:assert/strict'
import { createTradingMode } from '../server/tradingMode.mjs'
import { createDemoTrading } from '../server/demoTrading.mjs'

test('default demo rejects writes, even a direct write without request context', async () => {
  const mode = createTradingMode()
  assert.equal(mode.snapshot('a').mode, 'demo')
  assert.throws(() => mode.assertLiveWrite())
  await mode.run(mode.snapshot('a'), async () => { assert.throws(() => mode.assertLiveWrite()) })
  assert.throws(() => mode.run({ mode: 'live', revision: mode.snapshot('a').revision }, () => {}))
  assert.throws(() => mode.run({}, () => {}))
})
test('live requires explicit confirmation and a current session; restart always disarms', async () => {
  const mode = createTradingMode()
  const demo = mode.snapshot('a')
  assert.throws(() => mode.change('live', demo.revision, false, 'a'))
  assert.throws(() => mode.change('live', 'old', true, 'a'))
  const live = mode.change('live', demo.revision, true, 'a')
  await mode.run({ ...live, secret: 'must-not-be-echoed' }, async () => {
    mode.assertLiveWrite()
    assert.deepEqual(mode.request(), live)
  })
  assert.throws(() => mode.assertLiveWrite(), 'Live alone is insufficient without matching request scope')
  const restart = createTradingMode()
  assert.equal(restart.snapshot('a').mode, 'demo')
  assert.throws(() => restart.run(live, () => {}))
})
test('disarm invalidates pending/queued live writes even if armed again', async () => {
  const mode = createTradingMode()
  const live = mode.change('live', mode.snapshot('a').revision, true, 'a')
  let release
  const pending = mode.run(live, async () => {
    await new Promise(resolve => { release = resolve })
    assert.throws(() => mode.assertLiveWrite())
  })
  const demo = mode.change('demo', live.revision, false, 'a')
  mode.change('live', demo.revision, true, 'a')
  release()
  await pending
  assert.throws(() => mode.run(live, () => {}))
})

const config = { botId: 'demo-test', symbol: 'SOLUSDT', baseAsset: 'SOL', quoteAsset: 'USDT',
  lower: 90, upper: 110, grids: 4, orderSize: 0.1, useStartAsset: false }
test('demo simulates funded buys, fills and follow-up sales without importing live orders', async () => {
  let price = 100, balanceReads = 0
  const demo = createDemoTrading({ loadPrice: async () => price,
    loadBalance: async ({ currency }) => { balanceReads++; return currency === 'SOL' ? 0 : 100 } })
  const first = await demo.run({ ...config, knownOrders: [{ orderId: 'real-order', side: 'sell', price: 105 }] }, 'create')
  assert.equal(first.mode, 'demo')
  assert.equal(first.created.length, 2)
  assert.ok(first.created.every(o => o.orderId.startsWith('demo-')))
  assert.equal(first.openOrders.some(o => o.orderId === 'real-order'), false)
  assert.ok(Math.abs(first.balances.quote - 81.5) < 1e-8)
  price = 94
  const filled = await demo.run(config, 'monitor')
  assert.equal(filled.simulatedFills, 1)
  assert.ok(filled.openOrders.some(o => o.side === 'sell' && o.price === 100))
  price = 102
  const sold = await demo.run(config, 'monitor')
  assert.equal(sold.simulatedFills, 2)
  assert.ok(sold.openOrders.some(o => o.side === 'buy' && o.price === 95 && !o.status?.startsWith('locked')))
  assert.equal(balanceReads, 2, 'Do not refill virtual balances from the real account on every cycle')
  demo.clear()
  await demo.run(config, 'create')
  assert.equal(balanceReads, 4)
})
test('demo respects insufficient funds and isolates bots', async () => {
  const demo = createDemoTrading({ loadPrice: async () => 100, loadBalance: async () => 0 })
  const result = await demo.run(config, 'create')
  assert.equal(result.created.length, 0)
  const other = await demo.run({ ...config, botId: 'other' }, 'monitor')
  assert.equal(other.openOrders.length, 0)
})

 test('bot modes are independent and revisions cannot authorize another bot', async () => {
  const policy = createTradingMode()
  const demoB = policy.snapshot('b')
  const liveA = policy.change('live', policy.snapshot('a').revision, true, 'a')
  assert.deepEqual(policy.snapshot('b'), demoB)
  assert.throws(() => policy.run({ ...liveA, botId: 'b' }, () => {}))
  await policy.run(demoB, async () => assert.throws(() => policy.assertLiveWrite()))
  const liveB = policy.change('live', demoB.revision, true, 'b')
  policy.change('demo', liveA.revision, false, 'a')
  await policy.run(liveB, async () => policy.assertLiveWrite())
 })
