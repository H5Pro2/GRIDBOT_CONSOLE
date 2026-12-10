import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'

export function createTradingMode() {
  const states = new Map()
  const stateFor = (botId) => {
    if (typeof botId !== 'string' || !botId.trim()) throw new Error('Bot-ID erforderlich.')
    if (!states.has(botId)) states.set(botId, { botId, mode: 'demo', revision: randomUUID() })
    return states.get(botId)
  }
  const context = new AsyncLocalStorage()
  const snapshot = (botId) => ({ ...stateFor(botId) })
  const check = ({ botId, mode, revision }) => {
    const state = stateFor(botId)
    if (mode !== state.mode || revision !== state.revision) throw new Error('Handelsmodus wurde geändert oder ist nicht bestätigt. Bitte neu laden.')
  }
  return {
    snapshot,
    request: () => context.getStore(),
    change(mode, revision, confirmed, botId) {
      const state = stateFor(botId)
      if (!['demo', 'live'].includes(mode)) throw new Error('Ungültiger Handelsmodus.')
      if (revision !== state.revision) throw new Error('Veraltete Scharfschaltung. Bitte neu laden.')
      if (mode === 'live' && confirmed !== true) throw new Error('Live-Handel muss ausdrücklich bestätigt werden.')
      states.set(botId, { botId, mode, revision: randomUUID() })
      return snapshot(botId)
    },
    check,
    run(request, action) { check(request); return context.run({ botId: request.botId, mode: request.mode, revision: request.revision }, action) },
    assertLiveWrite() {
      const request = context.getStore()
      if (!request || stateFor(request.botId).mode !== 'live' || request.mode !== 'live') throw new Error('Demo-Sperre: echte Orderänderungen sind nicht freigegeben.')
      check(request)
    },
  }
}
