import { randomUUID } from 'node:crypto'
import { createPhemexMonitorHandler } from './phemexMonitor.mjs'
import { createOrderSizeReconciler } from './orderSizeReconciliation.mjs'

const memoryJournal = () => {
  const entries = new Map()
  return { load: async key => structuredClone(entries.get(key) ?? null),
    save: async (key, value) => { entries.set(key, structuredClone(value)) },
    remove: async key => { entries.delete(key) } }
}

// Only these read functions are injected. No exchange write function is reachable here.
export function createDemoTrading({ loadPrice, loadBalance }) {
  const sessions = new Map()
  return {
    clear() { sessions.clear() },
    reset(botId) { sessions.delete(botId) },
    async run(body, operation) {
      if (!body.botId) throw new Error('Bot-ID fehlt.')
      const symbol = `s${String(body.symbol || '').replace(/^s/, '').toUpperCase()}`
      if (!body.baseAsset || !body.quoteAsset || symbol === 's') throw new Error('Handelspaar fehlt.')
      const price = await loadPrice({ symbol })
      if (!Number.isFinite(price) || price <= 0) throw new Error('Kein gültiger Marktpreis für die Simulation.')
      let session = sessions.get(body.botId)
      if (!session || session.symbol !== symbol) {
        const [base, quote] = await Promise.all([
          loadBalance({ ...body, currency: body.baseAsset }), loadBalance({ ...body, currency: body.quoteAsset }),
        ])
        if (![base, quote].every(value => Number.isFinite(value) && value >= 0)) throw new Error('Kein gültiges Startguthaben für die Simulation.')
        session = { symbol, base, quote, orders: [], journal: memoryJournal(), replacements: memoryJournal(), known: [] }
        sessions.set(body.botId, session)
      }
      const open = () => session.orders.filter(order => order.ordStatus === 'New')
      const free = currency => currency === body.baseAsset
        ? session.base - open().filter(o => o.side === 'sell').reduce((n, o) => n + o.baseSize, 0)
        : session.quote - open().filter(o => o.side === 'buy').reduce((n, o) => n + o.price * o.baseSize, 0)
      // Conservative tick simulation: fills at the limit price, without fees/slippage or partial fills.
      for (const order of open()) {
        if (order.side === 'buy' ? price > order.price : price < order.price) continue
        order.ordStatus = 'Filled'
        const direction = order.side === 'buy' ? 1 : -1
        session.base += direction * order.baseSize
        session.quote -= direction * order.baseSize * order.price
      }
      const asHistory = order => order && ({ ...order, orderID: order.orderId, clOrdID: order.clientOrderId,
        side: order.side === 'buy' ? 'Buy' : 'Sell', ordType: 'Limit', priceEp: Math.round(order.price * 1e8),
        baseQtyEv: Math.round(order.baseSize * 1e8), cumBaseQtyEv: order.ordStatus === 'Filled' ? Math.round(order.baseSize * 1e8) : 0 })
      const dependencies = {
        loadPhemexLastPrice: async () => price,
        loadPhemexBalance: async ({ currency }) => Math.max(0, free(currency)),
        loadPhemexOpenOrders: async () => open().map(o => ({ ...o })),
        loadPhemexOrderById: async ({ orderId, clientOrderId }) => asHistory(session.orders.find(o => orderId ? o.orderId === orderId : o.clientOrderId === clientOrderId)),
        cancelPhemexOrder: async ({ orderId }) => {
          const order = open().find(o => o.orderId === orderId)
          if (!order) throw new Error('Demo-Order ist nicht mehr offen.')
          order.ordStatus = 'Canceled'
          return asHistory(order)
        },
        createPhemexLimitOrder: async order => {
          if (!Number.isFinite(order.baseSize) || order.baseSize <= 0 || !Number.isFinite(order.price) || order.price <= 0) throw new Error('Ungültige Demo-Order.')
          const available = free(order.side === 'buy' ? body.quoteAsset : body.baseAsset)
          if (available + 1e-8 < order.baseSize * (order.side === 'buy' ? order.price : 1)) throw new Error('Demo-Guthaben reicht nicht.')
          const created = { orderId: `demo-${randomUUID()}`, clientOrderId: order.clientOrderId,
            side: order.side, price: order.price, baseSize: order.baseSize, symbol, ordStatus: 'New' }
          session.orders.push(created)
          return asHistory(created)
        },
      }
      let result, status
      const handler = createPhemexMonitorHandler({ ...dependencies,
        mode: operation === 'create' ? 'create' : 'monitor', monitorJournal: session.journal,
        reconcileOrderSizes: createOrderSizeReconciler({ ...dependencies, journal: session.replacements }),
        readRequestJson: async () => ({ ...body, key: 'demo', secret: 'demo', knownOrders: session.known }),
        sendJson: (_, code, payload) => { status = code; result = payload },
        sleep: async () => {}, normalizeClientOrderId: value => value.slice(0, 40), toPhemexSpotSymbol: () => symbol,
      })
      await handler({}, {})
      if (status !== 200) throw new Error(result?.error || 'Demo fehlgeschlagen.')
      session.known = result.openOrders
      return { ...result, mode: 'demo', balances: { base: Math.max(0, free(body.baseAsset)), quote: Math.max(0, free(body.quoteAsset)) },
        message: 'DEMO – nur simulierte Orders', simulatedFills: session.orders.filter(o => o.ordStatus === 'Filled').length }
    },
  }
}
