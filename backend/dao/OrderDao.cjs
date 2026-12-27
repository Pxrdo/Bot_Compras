'use strict';

const path = require('path');
const CollectionDao = require('./CollectionDao.cjs');

class OrderDao extends CollectionDao {
  constructor(dataDir) {
    super(path.join(dataDir, 'orders.json'));
  }

  findByIdempotencyKey(idempotencyKey) {
    return this.findAll().find((o) => o.idempotencyKey === idempotencyKey) || null;
  }

  getTotalSpentByAccount(profileId, sinceIso = null) {
    return this.findAll((o) => {
      if (o.profileId !== profileId) return false;
      if (o.paymentStatus !== 'approved') return false;
      if (sinceIso && o.createdAt < sinceIso) return false;
      return true;
    }).reduce((acc, o) => acc + Number(o.totalAmount || 0), 0);
  }

  getGlobalSpent(sinceIso = null) {
    return this.findAll((o) => {
      if (o.paymentStatus !== 'approved') return false;
      if (sinceIso && o.createdAt < sinceIso) return false;
      return true;
    }).reduce((acc, o) => acc + Number(o.totalAmount || 0), 0);
  }
}

module.exports = OrderDao;