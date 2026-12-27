'use strict';

const path = require('path');
const CollectionDao = require('./CollectionDao.cjs');

class ProfileDao extends CollectionDao {
  constructor(dataDir) {
    super(path.join(dataDir, 'profiles.json'));
  }

  findByEmail(email) {
    const normalized = String(email || '').trim().toLowerCase();
    return this.findAll().find((p) => String(p.email || '').toLowerCase() === normalized) || null;
  }
}

module.exports = ProfileDao;