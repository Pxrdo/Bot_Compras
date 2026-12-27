'use strict';

const path = require('path');
const CollectionDao = require('./CollectionDao.cjs');

class CardDao extends CollectionDao {
  constructor(dataDir) {
    super(path.join(dataDir, 'cards.json'));
  }

  findByFingerprint(fingerprint) {
    return this.findAll().find((c) => c.fingerprint === fingerprint) || null;
  }
}

module.exports = CardDao;