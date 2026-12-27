'use strict';

const path = require('path');
const CollectionDao = require('./CollectionDao.cjs');

class HistoryDao extends CollectionDao {
  constructor(dataDir, { maxEntries = 2000 } = {}) {
    super(path.join(dataDir, 'history.json'));
    this.maxEntries = maxEntries;
  }

  async append(entry) {
    return this.store.enqueueMutation((items) => {
      const record = {
        ...entry,
        id: entry.id || `hist_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
        createdAt: entry.createdAt || new Date().toISOString(),
      };
      items.unshift(record);
      if (items.length > this.maxEntries) {
        items.length = this.maxEntries;
      }
      return { nextState: items, returnValue: record };
    });
  }

  async clear() {
    return this.replaceAll([]);
  }
}

module.exports = HistoryDao;