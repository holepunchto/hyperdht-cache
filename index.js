const Xache = require('xache')
const b4a = require('b4a')
const safetyCatch = require('safety-catch')
const RefCounter = require('refcounter')
const definition = require('./spec/hyperdb')

const COLLECTION = '@hyperdht-cache/closest-peers'

const DEFAULT_FLUSH_THRESHOLD = 128
const DEFAULT_MAX_SIZE = 4096
const DEFAULT_MAX_AGE = 21 * 24 * 60 * 60 * 1000
const DEFAULT_TIMESTAMP_SLACK = 2 * 60 * 60 * 1000

module.exports = class HyperDHTCache {
  static definition = definition
  static COLLECTION = COLLECTION

  constructor(db, opts = {}) {
    const {
      flushThreshold = DEFAULT_FLUSH_THRESHOLD,
      maxSize = DEFAULT_MAX_SIZE,
      maxAge = DEFAULT_MAX_AGE,
      timestampSlack = DEFAULT_TIMESTAMP_SLACK,
      collection = COLLECTION
    } = opts

    this.db = db
    this.collection = collection
    this.flushThreshold = flushThreshold
    this.maxAge = maxAge
    this.timestampSlack = timestampSlack

    // id -> entry, where id is the hex target and entry is { target, timestamp, peers }
    this._dirty = new Map() // written, not flushed yet
    this._writing = null // the dirty set currently being flushed, still readable
    this._cache = new Xache({ maxSize }) // mirrors what is persisted in the db
    this._flushing = null
    this._reads = new RefCounter() // db reads in flight, suspend waits for these

    this.suspended = false
  }

  get dirty() {
    return this._dirty.size
  }

  async getClosestPeers(target) {
    const id = b4a.toString(target, 'hex')

    let entry = this._peek(id)

    if (entry === null) {
      if (this.suspended) return null

      const stored = await this._get(target)

      // something might have been set or flushed while we read, that is always newer
      entry = this._peek(id)

      if (entry === null) {
        if (stored === null) return null
        entry = stored
        this._cache.set(id, entry)
      }
    }

    if (Date.now() - entry.timestamp > this.maxAge) return null

    return entry.peers
  }

  // dht-rpc awaits this before finishing a query, so it never waits for the db
  setClosestPeers(target, peers) {
    const entry = {
      target,
      timestamp: Date.now(),
      peers: peers.map(toPeer)
    }

    this._dirty.set(b4a.toString(target, 'hex'), entry)
    this._maybeFlushBackground()

    return Promise.resolve()
  }

  async suspend() {
    this.suspended = true
    await this._reads.idle()
  }

  resume() {
    this.suspended = false
    this._maybeFlushBackground()
  }

  async flush() {
    // wait for any running flush first, so everything dirty right now gets flushed
    while (this._flushing !== null) {
      try {
        await this._flushing
      } catch {
        // reported to whoever started that flush
      }
    }

    this._flushing = this._flush()

    try {
      await this._flushing
    } finally {
      this._flushing = null
    }
  }

  _maybeFlushBackground() {
    if (this.suspended || this._flushing !== null) return
    if (this._dirty.size >= this.flushThreshold) this._flushBackground()
  }

  async _flushBackground() {
    try {
      await this.flush()
    } catch (err) {
      safetyCatch(err) // the entries stay dirty and are retried on the next flush
    }
  }

  async close() {
    await this.flush()
    this._cache.destroy()
  }

  async _get(target) {
    this._reads.inc()
    try {
      return await this.db.get(this.collection, { target })
    } finally {
      this._reads.dec()
    }
  }

  _peek(id) {
    return (
      this._dirty.get(id) ||
      (this._writing !== null && this._writing.get(id)) ||
      this._cache.get(id)
    )
  }

  _unchanged(persisted, entry) {
    if (entry.timestamp - persisted.timestamp >= this.timestampSlack) return false
    return samePeers(persisted.peers, entry.peers)
  }

  async _flush() {
    if (this._dirty.size === 0) return

    const batch = this._dirty

    this._dirty = new Map()

    const writes = []

    for (const [id, entry] of batch) {
      const persisted = this._cache.get(id)
      if (persisted !== null && this._unchanged(persisted, entry)) continue
      writes.push([id, entry])
    }

    if (writes.length === 0) return

    this._writing = batch

    try {
      const tx = await this.db.exclusiveTransaction()

      try {
        for (const [, entry] of writes) await tx.insert(this.collection, entry)
        await tx.flush()
      } catch (err) {
        await tx.close()
        throw err
      }

      for (const [id, entry] of writes) this._cache.set(id, entry)
    } catch (err) {
      // put the batch back so the next flush retries it, unless a newer write came in
      for (const [id, entry] of batch) {
        if (!this._dirty.has(id)) this._dirty.set(id, entry)
      }
      throw err
    } finally {
      this._writing = null
    }
  }
}

function toPeer({ host, port }) {
  return { host, port }
}

// peers are sorted by distance to the target, so the order is stable
function samePeers(a, b) {
  if (a.length !== b.length) return false

  for (let i = 0; i < a.length; i++) {
    if (a[i].port !== b[i].port || a[i].host !== b[i].host) return false
  }

  return true
}
