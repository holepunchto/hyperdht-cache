// Run `npm run build` to regenerate ./spec when this changes
const path = require('path')
const Hyperschema = require('hyperschema')
const HyperDB = require('hyperdb/builder')
const build = require('./build')

const SCHEMA_DIR = path.join(__dirname, 'spec', 'hyperschema')
const DB_DIR = path.join(__dirname, 'spec', 'hyperdb')

const NAMESPACE = 'hyperdht-cache'

const schema = Hyperschema.from(SCHEMA_DIR)
build.schema(schema.namespace(NAMESPACE))
Hyperschema.toDisk(schema)

const db = HyperDB.from(SCHEMA_DIR, DB_DIR)
build.collection(db.namespace(NAMESPACE))
HyperDB.toDisk(db)
