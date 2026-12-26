   import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import getPort from 'get-port'
import { Low, Memory } from 'lowdb'
import { JSONFile } from 'lowdb/node'
import { temporaryDirectory } from 'tempy'

import { createApp, type AppOptions } from './app.ts'
import type { Data } from './service.ts'

type Test = {
  method: HTTPMethods
  url: string
  statusCode: number
}

type HTTPMethods = 'DELETE' | 'GET' | 'HEAD' | 'PATCH' | 'POST' | 'PUT' | 'OPTIONS'

const port = await getPort()

// Create custom static dir with an html file
const tmpDir = temporaryDirectory()
const file = 'file.html'
writeFileSync(join(tmpDir, file), 'utf-8')

const seed = (): Data => ({
  posts: [{ id: '1', title: 'foo' }],
  comments: [{ id: '1', postId: '1' }],
  object: { f1: 'foo' },
})

async function serve(db: Low<Data>, options: AppOptions, port: number) {
  const app = createApp(db, options)
  await new Promise<void>((resolve, reject) => {
    try {
      const server = app.listen(port, () => resolve())
      test.after(() => server.close())
    } catch (err) {
      reject(err)
    }
  })
  return `http://localhost:${port}`
}

// Create app
const db = new Low<Data>(new Memory<Data>(), {})
db.data = seed()
await serve(db, { static: [tmpDir] }, port)

const delayedDb = new Low<Data>(new Memory<Data>(), {})
delayedDb.data = seed()
const delayedUrl = await serve(delayedDb, { static: [tmpDir], delay: 10 }, await getPort())

await test('createApp', async (t) => {
  // URLs
  const POSTS = '/posts'
  const POSTS_WITH_COMMENTS = '/posts?_embed=comments'
  const POST_1 = '/posts/1'
  const POST_NOT_FOUND = '/posts/-1'
  const POST_WITH_COMMENTS = '/posts/1?_embed=comments'
  const COMMENTS = '/comments'
  const POST_COMMENTS = '/comments?postId=1'
  const NOT_FOUND = '/not-found'
  const OBJECT = '/object'
  const OBJECT_1 = '/object/1'

  const arr: Test[] = [
    // Static
    { method: 'GET', url: '/', statusCode: 200 },
    { method: 'GET', url: '/test.html', statusCode: 200 },
    { method: 'GET', url: `/${file}`, statusCode: 200 },

    // CORS
    { method: 'OPTIONS', url: POSTS, statusCode: 204 },

    // API
    { method: 'GET', url: POSTS, statusCode: 200 },
    { method: 'GET', url: POSTS_WITH_COMMENTS, statusCode: 200 },
    { method: 'GET', url: POST_1, statusCode: 200 },
    { method: 'GET', url: POST_NOT_FOUND, statusCode: 404 },
    { method: 'GET', url: POST_WITH_COMMENTS, statusCode: 200 },
    { method: 'GET', url: COMMENTS, statusCode: 200 },
    { method: 'GET', url: POST_COMMENTS, statusCode: 200 },
    { method: 'GET', url: OBJECT, statusCode: 200 },
    { method: 'GET', url: OBJECT_1, statusCode: 404 },
    { method: 'GET', url: NOT_FOUND, statusCode: 404 },

    { method: 'POST', url: POSTS, statusCode: 201 },
    { method: 'POST', url: POST_1, statusCode: 404 },
    { method: 'POST', url: POST_NOT_FOUND, statusCode: 404 },
    { method: 'POST', url: OBJECT, statusCode: 404 },
    { method: 'POST', url: OBJECT_1, statusCode: 404 },
    { method: 'POST', url: NOT_FOUND, statusCode: 404 },

    { method: 'PUT', url: POSTS, statusCode: 404 },
    { method: 'PUT', url: POST_1, statusCode: 200 },
    { method: 'PUT', url: OBJECT, statusCode: 200 },
    { method: 'PUT', url: OBJECT_1, statusCode: 404 },
    { method: 'PUT', url: POST_NOT_FOUND, statusCode: 404 },
    { method: 'PUT', url: NOT_FOUND, statusCode: 404 },

    { method: 'PATCH', url: POSTS, statusCode: 404 },
    { method: 'PATCH', url: POST_1, statusCode: 200 },
    { method: 'PATCH', url: OBJECT, statusCode: 200 },
    { method: 'PATCH', url: OBJECT_1, statusCode: 404 },
    { method: 'PATCH', url: POST_NOT_FOUND, statusCode: 404 },
    { method: 'PATCH', url: NOT_FOUND, statusCode: 404 },

    { method: 'DELETE', url: POSTS, statusCode: 404 },
    { method: 'DELETE', url: POST_1, statusCode: 200 },
    { method: 'DELETE', url: OBJECT, statusCode: 404 },
    { method: 'DELETE', url: OBJECT_1, statusCode: 404 },
    { method: 'DELETE', url: POST_NOT_FOUND, statusCode: 404 },
    { method: 'DELETE', url: NOT_FOUND, statusCode: 404 },
  ]

  for (const tc of arr) {
    await t.test(`${tc.method} ${tc.url}`, async () => {
      const response = await fetch(`http://localhost:${port}${tc.url}`, {
        method: tc.method,
      })
      assert.equal(
        response.status,
        tc.statusCode,
        `${response.status} !== ${tc.statusCode} ${tc.method} ${tc.url} failed`,
      )
      const body = await response.text()
      if (tc.statusCode === 404) {
        assert.deepEqual(JSON.parse(body), { error: 'Not Found' })
      }

      const delayed = await fetch(`${delayedUrl}${tc.url}`, { method: tc.method })
      assert.equal(delayed.status, response.status)
      // The created id is random
      const stripId = (text: string) =>
        tc.statusCode === 201 ? text.replace(/"id": ?"[^"]*"/, '') : text
      assert.equal(stripId(await delayed.text()), stripId(body))
    })
  }

  await t.test('GET /posts?_where=... uses JSON query', async () => {
    // Reset data since previous tests may have modified it
    db.data = {
      posts: [{ id: '1', title: 'foo' }],
      comments: [{ id: '1', postId: '1' }],
      object: { f1: 'foo' },
    }
    const where = encodeURIComponent(JSON.stringify({ title: { eq: 'foo' } }))
    const response = await fetch(`http://localhost:${port}/posts?_where=${where}`)
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.deepEqual(data, [{ id: '1', title: 'foo' }])
  })

  await t.test('GET /posts?_where=... overrides query params', async () => {
    const where = encodeURIComponent(JSON.stringify({ title: { eq: 'foo' } }))
    const response = await fetch(
      `http://localhost:${port}/posts?title:eq=bar&_where=${where}`,
    )
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.deepEqual(data, [{ id: '1', title: 'foo' }])
  })

  await t.test('POST /posts with array body returns 400', async () => {
    const response = await fetch(`http://localhost:${port}/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ title: 'foo' }]),
    })
    assert.equal(response.status, 400)
    const data = await response.json()
    assert.deepEqual(data, { error: 'Body must be a JSON object' })
  })

  await t.test('PATCH /posts/1 with string body returns 400', async () => {
    const response = await fetch(`http://localhost:${port}/posts/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify('hello'),
    })
    assert.equal(response.status, 400)
    const data = await response.json()
    assert.deepEqual(data, { error: 'Body must be a JSON object' })
  })

  await t.test('PUT /posts/1 with null body returns 400', async () => {
    const response = await fetch(`http://localhost:${port}/posts/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(null),
    })
    assert.equal(response.status, 400)
    const data = await response.json()
    assert.deepEqual(data, { error: 'Body must be a JSON object' })
  })
})

const DELAY = 500
const FAST = 250
// Node timers can fire a fraction of a millisecond early
const TOLERANCE = 2

async function timed(url: string, init?: RequestInit) {
  const start = performance.now()
  const response = await fetch(url, init)
  const body = await response.text()
  return { status: response.status, body, ms: performance.now() - start }
}

const jsonRequest = (method: string, body: string): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body,
})

await test('delay', async (t) => {
  const slowDb = new Low<Data>(new Memory<Data>(), {})
  slowDb.data = seed()
  const url = await serve(slowDb, { static: [tmpDir], delay: DELAY }, await getPort())
  await fetch(`${url}/`)

  await t.test('delayed server waits for GET, POST, PUT, PATCH, DELETE, 400 and 404', async () => {
    const cases: [string, string, number, string?][] = [
      ['GET', '/posts', 200],
      ['POST', '/posts', 201, '{"title":"bar"}'],
      ['PUT', '/posts/1', 200, '{"title":"bar"}'],
      ['PATCH', '/posts/1', 200, '{"title":"baz"}'],
      ['DELETE', '/posts/1', 200],
      ['GET', '/not-found', 404],
      ['POST', '/posts', 400, '[]'],
      ['GET', '/favicon.ico', 404],
    ]
    for (const [method, path, status, body] of cases) {
      const res = await timed(
        `${url}${path}`,
        body === undefined ? { method } : jsonRequest(method, body),
      )
      assert.equal(res.status, status, `${method} ${path}`)
      assert.ok(res.ms >= DELAY - TOLERANCE, `${method} ${path} took ${res.ms} ms`)
    }
  })

  await t.test('static file, home page, preflight and body-parsing error are not delayed', async () => {
    const cases: [string, number, RequestInit?][] = [
      [`/${file}`, 200],
      ['/', 200],
      ['/posts', 204, { method: 'OPTIONS' }],
      ['/posts', 500, jsonRequest('POST', '{')],
    ]
    for (const [path, status, init] of cases) {
      const res = await timed(`${url}${path}`, init)
      assert.equal(res.status, status, path)
      assert.ok(res.ms < FAST, `${path} took ${res.ms} ms`)
    }
  })

  await t.test('no delay when unset or 0', async () => {
    for (const options of [{}, { delay: 0 }]) {
      const fastDb = new Low<Data>(new Memory<Data>(), {})
      fastDb.data = seed()
      const fastUrl = await serve(fastDb, options, await getPort())
      await fetch(`${fastUrl}/`)
      const res = await timed(`${fastUrl}/posts`)
      assert.equal(res.status, 200)
      assert.ok(res.ms < FAST, `took ${res.ms} ms`)
    }
  })

  await t.test('write reaches the file only after the delay', async () => {
    const dbFile = join(temporaryDirectory(), 'db.json')
    writeFileSync(dbFile, JSON.stringify(seed()))
    const fileDb = new Low<Data>(new JSONFile<Data>(dbFile), {})
    await fileDb.read()
    const fileUrl = await serve(fileDb, { delay: DELAY }, await getPort())
    await fetch(`${fileUrl}/`)

    const before = readFileSync(dbFile, 'utf-8')
    const pending = fetch(`${fileUrl}/posts`, jsonRequest('POST', '{"title":"later"}'))
    await sleep(DELAY / 2)
    assert.equal(readFileSync(dbFile, 'utf-8'), before)
    assert.equal((await pending).status, 201)
    assert.match(readFileSync(dbFile, 'utf-8'), /later/)
  })

  await t.test('a disconnect during the wait does not cancel the write', async () => {
    const controller = new AbortController()
    const pending = fetch(`${url}/posts`, {
      ...jsonRequest('POST', '{"title":"aborted"}'),
      signal: controller.signal,
    })
    await sleep(DELAY / 2)
    controller.abort()
    await assert.rejects(pending)
    await sleep(DELAY)
    assert.match(JSON.stringify(slowDb.data), /aborted/)
  })

  await t.test('response uses the data as it is after the wait', async () => {
    const pending = timed(`${url}/posts`)
    await sleep(DELAY / 2)
    slowDb.data = { posts: [{ id: '2', title: 'edited' }] }
    assert.deepEqual(JSON.parse((await pending).body), [{ id: '2', title: 'edited' }])
  })
})
