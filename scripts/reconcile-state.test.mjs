import test from 'node:test'
import assert from 'node:assert/strict'
import { createStateReconciler } from '../server/reconcileState.mjs'

const lock = { side: 'buy', price: 90, orderId: 'buy', status: 'locked', lockedBySellOrderId: 'sell', lockedBySellPrice: 100 }
const args = { key: 'test', secret: 'test', symbol: 'sSOLUSDT', botId: 'bot', baseAsset: 'SOL', quoteAsset: 'USDT', lower: 80, upper: 110, grids: 3 }
test('explicit reset clears uncompleted locks even without any sale and persists empty state', async () => {
  const f = fixture()
  const result = await f.reconcile({ ...args, reset: true })
  assert.deepEqual(result.openOrders, [])
  assert.deepEqual(f.saved(), { orders: [], pending: null })
})
test('explicit reset preserves actual orders but removes historical associations', async () => {
  const f = fixture({ open: [{ orderId: 'open', side: 'sell', price: 100, baseSize: 0.1, sourceBuyPrice: 90, sourceBuyOrderId: 'buy' }] })
  const result = await f.reconcile({ ...args, reset: true })
  assert.deepEqual(result.openOrders, [{ orderId: 'open', side: 'sell', price: 100, baseSize: 0.1 }])
  assert.deepEqual(f.saved().orders, result.openOrders)
})
function fixture({ orders = [lock], open = [], exact, pending = null, replacement = null } = {}) {
  let saved
  const reconcile = createStateReconciler({
    journal: { load: async () => ({ orders, pending }), save: async (_, state) => { saved = state } },
    replacementJournal: { load: async () => replacement },
    loadPhemexOpenOrders: async () => open,
    loadPhemexOrderById: async () => exact,
    loadPhemexBalance: async () => 10,
    loadPhemexLastPrice: async () => 60,
  })
  return { reconcile, saved: () => saved }
}
test('confirmed sale clears lock without placing or canceling orders', async () => {
  const f = fixture({ exact: { orderID: 'sell', side: 'Sell', symbol: args.symbol, ordStatus: 'Filled' } })
  const result = await f.reconcile(args)
  assert.equal(result.cleared, 1)
  assert.deepEqual(result.openOrders, [])
  assert.deepEqual(f.saved().orders, [])
})
for (const exact of [undefined, { orderID: 'wrong', side: 'Sell', symbol: args.symbol, ordStatus: 'Filled' },
  { orderID: 'sell', side: 'Sell', symbol: args.symbol, ordStatus: 'PartiallyFilled' },
  { orderID: 'sell', side: 'Sell', symbol: args.symbol, ordStatus: 'Canceled' }]) {
  test(`uncertain or incomplete sale retains lock: ${JSON.stringify(exact)}`, async () => {
    const f = fixture({ exact })
    const result = await f.reconcile(args)
    assert.equal(result.cleared, 0)
    assert.deepEqual(f.saved().orders, [lock])
  })
}
test('current orders survive and a filled buy remains recoverable by normal monitoring', async () => {
  const buy = { side: 'buy', price: 90, orderId: 'buy', baseSize: 0.1 }
  const open = [{ side: 'sell', price: 110, orderId: 'open', baseSize: 0.2 }]
  const f = fixture({ orders: [buy], open, exact: { orderID: 'buy', side: 'Buy', symbol: args.symbol, ordStatus: 'Filled' } })
  const result = await f.reconcile(args)
  assert.deepEqual(f.saved().orders, [...open, buy])
  assert.equal(result.openOrders[1].status, 'locked-pending')
})
for (const options of [{ pending: { clientOrderId: 'pending' } }, { replacement: { phase: 'canceling' } }]) {
  test(`pending transaction blocks reset: ${JSON.stringify(options)}`, async () => {
    const f = fixture(options)
    await assert.rejects(f.reconcile(args))
    assert.equal(f.saved(), undefined)
  })
}
