import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

import getPort from 'get-port'
import { temporaryDirectory } from 'tempy'

const nodeArgs = ['--experimental-strip-types', fileURLToPath(new URL('bin.ts', import.meta.url))]
const env = { ...process.env, FORCE_COLOR: '0' }
const dbFile = join(temporaryDirectory(), 'db.json')
writeFileSync(dbFile, JSON.stringify({ posts: [{ id: '1' }] }))

function run(...args: string[]) {
  return spawnSync(process.execPath, [...nodeArgs, ...args], {
    env,
    encoding: 'utf-8',
    timeout: 10_000,
  })
}

async function start(t: TestContext, ...args: string[]) {
  const port = await getPort()
  const child = spawn(process.execPath, [...nodeArgs, '--port', String(port), ...args, dbFile], {
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  t.after(() => child.kill())
  let output = ''
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.includes('Endpoints:')) resolve()
    })
    child.on('exit', (code) => reject(new Error(`exited with ${code}: ${output}`)))
  })
  const url = `http://localhost:${port}`
  await fetch(`${url}/`)
  return { url, output }
}

async function timed(...urls: string[]) {
  const start = performance.now()
  await Promise.all(
    urls.map(async (url) => {
      const response = await fetch(url)
      assert.equal(response.status, 200)
      await response.text()
    }),
  )
  return performance.now() - start
}

await test('README documents `--delay`', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf-8')
  assert.match(readme, /--delay/)
  assert.doesNotMatch(readme, /removed `--delay`/)
})

await test('--delay', { timeout: 60_000 }, async (t) => {
  await t.test('invalid values', async (t) => {
    const port = await getPort()
    const results = [
      [dbFile, '--delay'],
      [dbFile, '--delay='],
      ['--delay', dbFile],
      [dbFile, '--delay', 'abc'],
      [dbFile, '--delay', '100ms'],
      [dbFile, '--delay', '-5'],
      [dbFile, '--delay=-5'],
      [dbFile, '-d', '-5'],
      [dbFile, '--delay', '1.5'],
      [dbFile, '--delay', '2147483648'],
    ].map((args) => ({ name: args.join(' '), ...run('--port', String(port), ...args) }))

    await t.test('invalid values print one clear message', () => {
      for (const { name, stdout, stderr } of results) {
        assert.match(stdout.trim(), /^.*--delay.*from 0 to 2147483647.*$/, name)
        assert.doesNotMatch(stderr, /^\s+at /m, name)
      }
    })

    await t.test('invalid values exit 1 and the port stays closed', async () => {
      for (const { name, status } of results) {
        assert.equal(status, 1, name)
      }
      await assert.rejects(fetch(`http://localhost:${port}/`))
    })
  })

  await t.test('other options keep their parse errors', () => {
    const { stdout, stderr } = run(dbFile, '--port', '-5')
    assert.doesNotMatch(stdout, /2147483647/)
    assert.match(stderr, /ERR_PARSE_ARGS_INVALID_OPTION_VALUE/)
  })

  await t.test('`-d` delays a GET', async (t) => {
    const { url } = await start(t, '-d', '500')
    const ms = await timed(`${url}/posts`)
    assert.ok(ms >= 498, `took ${ms} ms`)
  })

  await t.test('`--delay 0` starts and answers without a wait', async (t) => {
    const { url, output } = await start(t, '--delay', '0')
    assert.doesNotMatch(output, /delay/i)
    const ms = await timed(`${url}/posts`)
    assert.ok(ms < 250, `took ${ms} ms`)
  })

  await t.test('`--help` lists the option', () => {
    assert.match(run('--help').stdout, /-d, --delay <ms> +.*delay.*milliseconds.*default: 0/i)
  })

  await t.test('startup output shows 1000 ms; 10 parallel GETs finish in < 2000 ms', async (t) => {
    const { url, output } = await start(t, '--delay', '1000')
    assert.match(output, /delay.*\b1000 ms/i)
    const ms = await timed(...Array.from({ length: 10 }, () => `${url}/posts`))
    assert.ok(ms >= 998 && ms < 2000, `took ${ms} ms`)
  })
})
