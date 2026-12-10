import test from 'node:test'
import { createServer, loadConfigFromFile } from 'vite'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

test('Vite browser proxy allows confirmed per-bot switching and rejects foreign, legacy and stale requests without exchange calls', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gridbot-mode-test-'))
  let child, origin, proxy
  try {
    const guard = join(directory, 'guard.mjs')
    await writeFile(guard, "globalThis.fetch = () => { console.error('UNEXPECTED_EXCHANGE_CALL'); throw new Error('External requests forbidden in this test') }\n")
    child = spawn(process.execPath, ['--import', pathToFileURL(guard).href, resolve('server.mjs')], {
      cwd: directory, env: { ...process.env, PORT: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    for (let i = 0; i < 100 && !output.includes('listening on'); i++) await delay(50)
    const port = output.match(/http:\/\/127.0.0.1:(\d+)/)?.[1]
    assert.ok(port, output)
    origin = `http://127.0.0.1:${port}`
    const config = await loadConfigFromFile({ command: 'serve', mode: 'development' }, resolve('vite.config.ts'))
    proxy = await createServer({ configFile: false, root: directory, envDir: directory, server: { host: '127.0.0.1', port: 0, proxy: { '/api': { ...config.config.server.proxy['/api'], target: origin } } } })
    await proxy.listen()
    origin = `http://127.0.0.1:${proxy.httpServer.address().port}`
    const post = (path, body, headers = {}) => fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const initial = await (await fetch(origin + '/api/trading-mode?botId=a')).json()
    assert.equal(initial.mode, 'demo')
    for (const path of ['/api/phemex/create-grid', '/api/phemex/monitor']) {
      assert.equal((await post(path, {})).ok, false)
      assert.equal((await post(path, { botId: 'a', mode: 'live', revision: initial.revision })).ok, false)
    }
    assert.equal((await post('/api/trading-mode', { botId: 'a', mode: 'live', revision: initial.revision, confirmed: true })).status, 403)
    assert.equal((await post('/api/trading-mode', { botId: 'a', mode: 'live', revision: initial.revision, confirmed: true }, { Origin: 'https://example.com', 'X-Gridbot-Mode': 'confirm' })).status, 403)
    const headers = { Origin: origin, 'X-Gridbot-Mode': 'confirm' }
    assert.equal((await post('/api/trading-mode', { botId: 'a', mode: 'live', revision: initial.revision }, headers)).ok, false)
    const liveResponse = await post('/api/trading-mode', { botId: 'a', mode: 'live', revision: initial.revision, confirmed: true }, headers)
    assert.equal(liveResponse.ok, true)
    const live = await liveResponse.json()
    const demo = await post('/api/trading-mode', { botId: 'a', mode: 'demo', revision: live.revision }, headers)
    assert.equal(demo.ok, true)
    assert.equal((await post('/api/phemex/monitor', live)).ok, false)
    assert.equal(output.includes('UNEXPECTED_EXCHANGE_CALL'), false, output)
  } finally {
    if (origin) await fetch(origin + '/api/shutdown', { method: 'POST', headers: { Origin: origin, 'X-Gridbot-Shutdown': 'confirm' } })
    if (child && child.exitCode === null) await new Promise(resolve => child.once('exit', resolve))
    await proxy?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
