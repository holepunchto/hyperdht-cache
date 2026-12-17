# hyperdht-cache

A persisted cache for closest peers, for use with the `cache` option in [dht-rpc](https://github.com/holepunchto/dht-rpc).

```
npm install hyperdht-cache
```

## Usage

```js
const DHT = require('dht-rpc')
const HyperDB = require('hyperdb')
const HyperDHTCache = require('hyperdht-cache')

const db = HyperDB.rocks('./cache.db', HyperDHTCache.definition)
const cache = new HyperDHTCache(db)

const dht = new DHT({ cache })

// on shutdown
await cache.close() // flushes, does not close the db
await db.close()
```

Writes go to an in-memory dirty set and are only written to the db when the dirty set reaches `flushThreshold` entries, or when you call `flush()`. Reads are served from the dirty set, then an in-memory cache, then the db.

## API

#### `cache = new HyperDHTCache(db, [options])`

`db` is a HyperDB made with `HyperDHTCache.definition`, or your own definition if you pass `collection` (see below).

```js
{
  flushThreshold: 128, // flush in the background when this many entries are dirty
  maxSize: 4096, // max size of the in-memory read cache
  maxAge: 21 * 24 * 60 * 60 * 1000, // entries older than this are not returned
  timestampSlack: 2 * 60 * 60 * 1000, // see flush
  collection: '@hyperdht-cache/closest-peers' // the collection to store entries in
}
```

#### `peers = await cache.getClosestPeers(target)`

Returns `[{ host, port }, ...]` or `null`.

#### `await cache.setClosestPeers(target, peers)`

Adds `{ target, timestamp: Date.now(), peers }` to the dirty set.

#### `await cache.flush()`

Writes the dirty set to the db. An entry is skipped if the read cache has the persisted entry for the same target, with the same peers, and a timestamp less than `timestampSlack` older.

#### `await cache.suspend()`

Stops touching the db, for when the db is about to be suspended. Reads are served from memory only, returning `null` for anything else, and writes stay in the dirty set without flushing in the background. Resolves once the reads already sent to the db are done. A running flush is not waited for, so call `flush()` first to persist the dirty set.

#### `cache.resume()`

Uses the db again, and flushes in the background if the dirty set is over `flushThreshold`.

#### `cache.suspended`

Whether the cache is suspended.

#### `await cache.close()`

Flushes and frees the read cache. The db is yours to close.

#### `cache.dirty`

How many entries are waiting to be flushed.

#### `HyperDHTCache.definition`

The bundled HyperDB definition, containing only the cache collection.

#### `HyperDHTCache.COLLECTION`

The default collection name, `@hyperdht-cache/closest-peers`.

#### `cache.collection`

The collection this cache reads from and writes to.

## Using your own db

To keep the cache in a db you already have, register the collection in your own schema build using `hyperdht-cache/build`. Both helpers take a namespace and an optional name (defaults to `closest-peers`), and expect the same namespace name on the schema and the db side.

```js
const Hyperschema = require('hyperschema')
const HyperDB = require('hyperdb/builder')
const build = require('hyperdht-cache/build')

const schema = Hyperschema.from(SCHEMA_DIR)
const ns = schema.namespace('app')
// ...your own structs
build.schema(ns, 'dht-peers')
Hyperschema.toDisk(schema)

const db = HyperDB.from(SCHEMA_DIR, DB_DIR)
const dbNs = db.namespace('app')
// ...your own collections
build.collection(dbNs, 'dht-peers') // returns '@app/dht-peers'
HyperDB.toDisk(db)
```

Then pass the collection name to the cache

```js
const cache = new HyperDHTCache(db, { collection: '@app/dht-peers' })
```

#### `build.schema(schemaNamespace, [name])`

Registers the entry struct on a Hyperschema namespace. `name` defaults to `closest-peers`.

The struct is `{ target: fixed32, timestamp: uint, peers: ipv4Address[] }`.

#### `collection = build.collection(dbNamespace, [name])`

Registers the collection on a HyperDB builder namespace, keyed by `target`, and returns its full name, ie. `@app/dht-peers`.

The struct has to be registered with `build.schema` under the same namespace name and `name`.
