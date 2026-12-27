'use strict';

const fs = require('fs');
const { join, resolve: resolvePath } = require('node:path');
require('./env.cjs');

if (process.env.TRACE) {
  require('./trace.cjs');
}

/** Loads a plugin manifest from disk. */
function loadPlugin(name) {
  const yaml = require('js-yaml');
  const { merge } = require('./merge.cjs');
  const manifest = fs.readFileSync(join(resolvePath('plugins'), name), 'utf8');
  return merge(yaml.load(manifest), require(name));
}

class Registry {
  items = new Map();

  load(id) {
    require('./registry-hooks.cjs');
    this.items.set(id, loadPlugin(id));
  }
}

Registry.prototype.reset = function () {
  this.items.clear();
};

exports.version = '1.0.0';

module.exports = {
  Registry,
  loadPlugin,
  helpers: {
    noop() {},
  },
};
