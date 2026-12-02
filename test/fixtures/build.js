// Builds a spec where the cache lives in an app's own namespace, under a custom name.
// Run with `node test/fixtures/build.js`, the output is checked in.
const path = require('path')
const Hyperschema = require('hyperschema')
const HyperDB = require('hyperdb/builder')
const build = require('../../build')

const SCHEMA_DIR = path.join(__dirname, 'spec', 'hyperschema')
const DB_DIR = path.join(__dirname, 'spec', 'hyperdb')

const schema = Hyperschema.from(SCHEMA_DIR)
const ns = schema.namespace('app')

ns.register({
  name: 'thing',
  fields: [{ name: 'name', type: 'string', required: true }]
})

build.schema(ns, 'dht-peers')
Hyperschema.toDisk(schema)

const db = HyperDB.from(SCHEMA_DIR, DB_DIR)
const dbNs = db.namespace('app')

dbNs.collections.register({ name: 'thing', schema: '@app/thing', key: ['name'] })

build.collection(dbNs, 'dht-peers')
HyperDB.toDisk(db)
