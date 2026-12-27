'use strict';

const path = require('path');
const CollectionDao = require('./CollectionDao.cjs');

class TaskDao extends CollectionDao {
  constructor(dataDir) {
    super(path.join(dataDir, 'tasks.json'));
  }

  findByStatus(statuses) {
    const allowed = new Set(Array.isArray(statuses) ? statuses : [statuses]);
    return this.findAll((t) => allowed.has(t.status));
  }
}

module.exports = TaskDao;