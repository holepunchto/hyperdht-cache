const test = require('brittle')
const tmp = require('test-tmp')
const HyperDB = require('hyperdb')
const b4a = require('b4a')
const HyperDHTCache = require('../')

const HOUR = 60 * 60 * 1000

test('set and get before flush', async function (t) {
  const { cache, db } = await create(t)

  t.is(await cache.getClosestPeers(target(1)), null)

  await cache.setClosestPeers(target(1), peers(3))

  t.alike(strip(await cache.getClosestPeers(target(1))), peers(3))
  t.is(cache.dirty, 1)
  t.is(await db.get(HyperDHTCache.COLLECTION, { target: target(1) }), null, 'not persisted yet')
})

test('strips extra fields from peers', async function (t) {
  const { cache } = await create(t)

  const nodes = peers(2).map((p) => ({ ...p, id: b4a.alloc(32), to: null }))
  await cache.setClosestPeers(target(1), nodes)

  t.alike(strip(await cache.getClosestPeers(target(1))), peers(2))
})

test('flush persists and can be reloaded', async function (t) {
  const dir = await tmp(t)
  const a = await create(t, { dir })

  await a.cache.setClosestPeers(target(1), peers(3))
  await a.cache.setClosestPeers(target(2), peers(5))
  await a.cache.flush()

  t.is(a.cache.dirty, 0)

  await a.cache.close()
  await a.db.close()

  const b = await create(t, { dir })

  t.alike(strip(await b.cache.getClosestPeers(target(1))), peers(3))
  t.alike(strip(await b.cache.getClosestPeers(target(2))), peers(5))
  t.is(await b.cache.getClosestPeers(target(3)), null)
})

test('auto flushes when the dirty set hits the threshold', async function (t) {
  const { cache, db } = await create(t, { flushThreshold: 4 })

  for (let i = 0; i < 3; i++) await cache.setClosestPeers(target(i), peers(2))

  t.is(cache.dirty, 3)
  t.is(await count(db), 0)

  await cache.setClosestPeers(target(3), peers(2))
  await cache.flush() // waits for the background flush

  t.is(cache.dirty, 0)
  t.is(await count(db), 4)
})

test('flush skips unchanged entries within the timestamp slack', async function (t) {
  const { cache, db } = await create(t)

  await cache.setClosestPeers(target(1), peers(3))
  await cache.flush()

  const first = await db.get(HyperDHTCache.COLLECTION, { target: target(1) })

  // same peers, a bit later
  await cache.setClosestPeers(target(1), peers(3))
  cache._dirty.get(id(1)).timestamp = first.timestamp + HOUR
  await cache.flush()

  const second = await db.get(HyperDHTCache.COLLECTION, { target: target(1) })
  t.is(second.timestamp, first.timestamp, 'not rewritten')

  // same peers, past the slack
  await cache.setClosestPeers(target(1), peers(3))
  cache._dirty.get(id(1)).timestamp = first.timestamp + 3 * HOUR
  await cache.flush()

  const third = await db.get(HyperDHTCache.COLLECTION, { target: target(1) })
  t.is(third.timestamp, first.timestamp + 3 * HOUR, 'rewritten')
})

test('flush writes entries with changed peers', async function (t) {
  const { cache, db } = await create(t)

  await cache.setClosestPeers(target(1), peers(3))
  await cache.flush()

  await cache.setClosestPeers(target(1), peers(4))
  await cache.flush()

  const stored = await db.get(HyperDHTCache.COLLECTION, { target: target(1) })
  t.alike(strip(stored.peers), peers(4))
  t.alike(strip(await cache.getClosestPeers(target(1))), peers(4))
})

test('flush writes entries that are not in the read cache', async function (t) {
  const { cache, db } = await create(t)

  await cache.setClosestPeers(target(1), peers(3))
  await cache.flush()

  const first = await db.get(HyperDHTCache.COLLECTION, { target: target(1) })

  cache._cache.clear()

  await cache.setClosestPeers(target(1), peers(3))
  cache._dirty.get(id(1)).timestamp = first.timestamp + HOUR
  await cache.flush()

  const second = await db.get(HyperDHTCache.COLLECTION, { target: target(1) })
  t.is(second.timestamp, first.timestamp + HOUR)
})

test('entries older than maxAge are not returned', async function (t) {
  const { cache } = await create(t, { maxAge: HOUR })

  await cache.setClosestPeers(target(1), peers(3))
  cache._dirty.get(id(1)).timestamp -= 2 * HOUR

  t.is(await cache.getClosestPeers(target(1)), null)

  await cache.flush()

  t.is(await cache.getClosestPeers(target(1)), null)
})

test('concurrent flushes and writes during a flush', async function (t) {
  const { cache, db } = await create(t)

  await cache.setClosestPeers(target(1), peers(3))
  const flushing = cache.flush()

  t.alike(strip(await cache.getClosestPeers(target(1))), peers(3), 'readable while flushing')

  await cache.setClosestPeers(target(2), peers(2))
  await Promise.all([flushing, cache.flush(), cache.flush()])

  t.is(cache.dirty, 0)
  t.is(await count(db), 2)
})

test('failed flush keeps the entries dirty', async function (t) {
  const { cache, db } = await create(t)

  await cache.setClosestPeers(target(1), peers(3))

  const exclusiveTransaction = db.exclusiveTransaction
  db.exclusiveTransaction = async () => {
    throw new Error('nope')
  }

  await t.exception(cache.flush(), /nope/)
  t.is(cache.dirty, 1)
  t.alike(strip(await cache.getClosestPeers(target(1))), peers(3))

  db.exclusiveTransaction = exclusiveTransaction
  await cache.flush()

  t.is(cache.dirty, 0)
  t.is(await count(db), 1)
})

test('custom collection in an app namespace', async function (t) {
  const definition = require('./fixtures/spec/hyperdb')
  const collection = '@app/dht-peers'

  const dir = await tmp(t)
  const db = HyperDB.rocks(dir, definition)
  const cache = new HyperDHTCache(db, { collection })

  t.teardown(() => db.close())

  await db.insert('@app/thing', { name: 'other app data' })
  await db.flush()

  await cache.setClosestPeers(target(1), peers(3))
  await cache.flush()

  const stored = await db.get(collection, { target: target(1) })
  t.alike(strip(stored.peers), peers(3))

  cache._cache.clear()
  t.alike(strip(await cache.getClosestPeers(target(1))), peers(3))
  t.alike(await db.get('@app/thing', { name: 'other app data' }), { name: 'other app data' })
})

test('suspend serves reads from memory and holds writes', async function (t) {
  const { cache, db } = await create(t, { flushThreshold: 2 })

  await cache.setClosestPeers(target(1), peers(3))
  await cache.flush()

  await cache.suspend()
  t.ok(cache.suspended)
  await db.db.suspend()

  t.alike(strip(await cache.getClosestPeers(target(1))), peers(3), 'served from memory')
  t.is(await cache.getClosestPeers(target(2)), null, 'not read from the suspended db')

  await cache.setClosestPeers(target(3), peers(2))
  await cache.setClosestPeers(target(4), peers(2))
  t.is(cache.dirty, 2, 'not flushed to the suspended db')

  await db.db.resume()
  cache.resume()
  t.absent(cache.suspended)

  await cache.flush()
  t.is(cache.dirty, 0)
  t.is(await count(db), 3)
})

test('suspend waits for the reads already sent to the db', async function (t) {
  const { cache, db } = await create(t)

  await cache.setClosestPeers(target(1), peers(3))
  await cache.flush()
  cache._cache.clear()

  const reading = cache.getClosestPeers(target(1))

  await cache.suspend()
  await db.db.suspend()

  t.alike(strip(await reading), peers(3), 'the read finished before the db suspended')

  await db.db.resume()
})

async function create(t, opts = {}) {
  const dir = opts.dir || (await tmp(t))
  const db = HyperDB.rocks(dir, HyperDHTCache.definition)
  const cache = new HyperDHTCache(db, opts)

  t.teardown(async function () {
    if (db.closed) return
    await cache.close()
    await db.close()
  })

  return { cache, db }
}

function count(db) {
  return db
    .find(HyperDHTCache.COLLECTION)
    .toArray()
    .then((all) => all.length)
}

function target(n) {
  return b4a.alloc(32, n)
}

function id(n) {
  return b4a.toString(target(n), 'hex')
}

function peers(n) {
  const all = []
  for (let i = 0; i < n; i++) all.push({ host: '127.0.0.' + (i + 1), port: 10000 + i })
  return all
}

// entries decoded from the db also carry family: 4
function strip(peers) {
  return peers.map(({ host, port }) => ({ host, port }))
}
