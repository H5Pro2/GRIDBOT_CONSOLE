import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

test('HTTP mode gate rejects legacy, forged and stale live requests without any exchange call', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gridbot-mode-test-'))
  let child, origin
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
    const post = (path, body, headers = {}) => fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const initial = await (await fetch(origin + '/api/trading-mode?botId=a')).json()
    assert.equal(initial.mode, 'demo')
    for (const path of ['/api/phemex/create-grid', '/api/phemex/monitor']) {
      assert.equal((await post(path, {})).ok, false)
      assert.equal((await post(path, { botId: 'a', mode: 'live', revision: initial.revision })).ok, false)
    }
    assert.equal((await post('/api/trading-mode', { botId: 'a', mode: 'live', revision: initial.revision, confirmed: true })).status, 403)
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
    await rm(directory, { recursive: true, force: true })
  }
})
