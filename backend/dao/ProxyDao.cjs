'use strict';

const path = require('path');
const CollectionDao = require('./CollectionDao.cjs');

class ProxyDao extends CollectionDao {
  constructor(dataDir) {
    super(path.join(dataDir, 'proxies.json'));
  }

  findActive() {
    return this.findAll((p) => p.enabled !== false && p.status !== 'banned');
  }
}

module.exports = ProxyDao;