import { filledSize } from './orderSizeReconciliation.mjs'

// Reconcile bookkeeping only. Deliberately has no order creation/cancellation dependency.
export function createStateReconciler({ journal, replacementJournal, loadPhemexOpenOrders, loadPhemexOrderById,
  loadPhemexBalance, loadPhemexLastPrice }) {
  return async function reconcile({ key, secret, symbol, botId, baseAsset, quoteAsset, lower, upper, grids, knownOrders = [], reset = false }) {
    if (!key || !secret || !botId || !symbol || !baseAsset || !quoteAsset) throw new Error('Bot, Handelspaar oder Zugangsdaten fehlen.')
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || upper <= lower || !Number.isInteger(grids) || grids < 2 || grids > 200) throw new Error('Grid-Bereich ist ungültig.')
    const account = `${key}:${symbol}:${botId}`
    const state = await journal.load(account)
    if (state?.pending) throw new Error('Eine Orderübermittlung ist noch ungeklärt. Der Zustand wird nicht zurückgesetzt; zuerst regulär überwachen.')
    if (await replacementJournal?.load(`${key}:${symbol}`)) throw new Error('Eine Größenanpassung ist noch nicht abgeschlossen. Der Zustand bleibt erhalten; zuerst regulär überwachen.')
    const known = state?.orders ?? knownOrders
    const auth = { key, secret, symbol }
    const [allOpen, base, quote, livePrice] = await Promise.all([
      loadPhemexOpenOrders({ ...auth, includeRecent: !reset }), loadPhemexBalance({ ...auth, currency: baseAsset }),
      loadPhemexBalance({ ...auth, currency: quoteAsset }), loadPhemexLastPrice({ symbol }),
    ])
    const levels = Array.from({ length: grids + 1 }, (_, i) => Number((lower + (upper - lower) * i / grids).toFixed(8)))
    const open = allOpen.filter(o => String(o.clientOrderId || '').startsWith('gb2-')
      || known.some(k => k.orderId && k.orderId === o.orderId)
      || levels.some(p => Math.abs(p - o.price) < 0.0001))
    if (reset) {
      // Explicit reset discards cycle associations, not exchange orders or asset balances.
      const current = open.map(({ status, lockedBySellPrice, lockedBySellOrderId, sourceBuyPrice, sourceBuyOrderId, ...order }) => order)
      await journal.save(account, { orders: current, pending: null })
      return { openOrders: current, balances: { base, quote }, livePrice,
        message: `Zustand zurückgesetzt: alte Sperren und Zuordnungen gelöscht; ${current.length} offene Börsenorders übernommen. Keine Börsenorder verändert.` }
    }
    const histories = new Map()
    const history = async (id, side) => {
      if (!id) return null
      if (!histories.has(id)) {
        try { histories.set(id, await loadPhemexOrderById({ ...auth, orderId: id })) }
        catch { histories.set(id, null) }
      }
      const exact = histories.get(id)
      if (String(exact?.orderID ?? exact?.orderId ?? '') !== id
        || String(exact?.side).toLowerCase() !== side || exact?.symbol !== symbol) return null
      return exact
    }
    const status = o => String(o?.ordStatus ?? o?.orderStatus ?? o?.status ?? '').toLowerCase()
    const retained = []
    const display = [...open]
    let cleared = 0, unresolved = 0
    for (const order of known) {
      if (String(order.status || '').startsWith('locked')) {
        const sellId = order.lockedBySellOrderId
        const sellOpen = sellId && allOpen.some(o => o.orderId === sellId)
        const sell = !sellOpen && sellId ? await history(sellId, 'sell') : null
        if (status(sell) === 'filled') { cleared++; continue }
        retained.push(order)
        display.push(order)
        if (!sellOpen) unresolved++
        continue
      }
      if (open.some(o => o.orderId === order.orderId)) continue
      const exact = await history(order.orderId, order.side)
      if ((order.side === 'sell' && status(exact) === 'filled')
        || (['canceled', 'cancelled', 'rejected'].includes(status(exact)) && filledSize(exact) === 0)) {
        cleared++
        continue
      }
      // Missing buys may be filled; keep their original identity for the normal monitor.
      retained.push(order)
      display.push({ ...order, status: 'locked-pending',
        lockedBySellPrice: order.lockedBySellPrice ?? (order.side === 'buy' ? levels.find(p => p > order.price + 0.0001) : undefined) })
      unresolved++
    }
    await journal.save(account, { ...(state ?? {}), orders: [...open, ...retained], pending: null })
    return { openOrders: display, balances: { base, quote }, livePrice, cleared, unresolved,
      message: `Abgeglichen: ${open.length} offene Orders, ${cleared} erledigte Einträge entfernt, ${unresolved} ungeklärte Einträge erhalten. Keine Börsenorder verändert.` }
  }
}
