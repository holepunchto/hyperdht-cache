const NAME = 'closest-peers'

// Registers the entry struct on a hyperschema namespace
exports.schema = function schema(ns, name = NAME) {
  ns.register({
    name,
    fields: [
      { name: 'target', type: 'fixed32', required: true },
      { name: 'timestamp', type: 'uint', required: true },
      { name: 'peers', type: 'ipv4Address', array: true, required: true }
    ]
  })
}

// Registers the collection on a hyperdb builder namespace.
// Expects the struct to be registered under the same namespace and name.
exports.collection = function collection(ns, name = NAME) {
  ns.collections.register({
    name,
    schema: `@${ns.name}/${name}`,
    key: ['target']
  })

  return `@${ns.name}/${name}`
}
